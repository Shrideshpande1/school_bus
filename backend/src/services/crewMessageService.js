/**
 * Crew-to-parent contact (`CA-08`, `CA-10`, `CA-11`).
 *
 * A caretaker on a bus that is stuck at a level crossing needs to tell
 * thirty families they will be twenty minutes late. Today that happens on
 * WhatsApp, from a personal number, to a group somebody assembled by hand —
 * which is why the brief asks for an approved channel instead.
 *
 * Three constraints define it, and all three are enforced here rather than in
 * the route, because they are what makes the channel approved:
 *
 *   1. **The audience is derived, never typed.** A crew member cannot address
 *      a parent. They address *this run's parents*, and the manifest decides
 *      who that is. There is no field in which to name somebody.
 *   2. **Only their own trip.** Membership is `staffId` against the trip's
 *      driver and caretaker — the same seam `deviationService` and
 *      `trackingService` use, not a second rule written here.
 *   3. **Nobody learns a phone number.** The message goes through the
 *      notification pipeline. A reply comes back as a query (`PA-09`), not as
 *      a call.
 *
 * The wording is built from a kind and an optional note rather than typed
 * freely, because `CLAUDE.md` requires the crew interface to minimise
 * interaction while the vehicle is moving. A caretaker taps "running late",
 * sets twenty minutes, and sends.
 */
import mongoose from 'mongoose';

import { CrewMessage } from '../models/CrewMessage.js';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Student } from '../models/Student.js';
import { Teacher } from '../models/Teacher.js';
import { User } from '../models/User.js';

import { recordAudit } from './auditService.js';
import { notify, staffWithPermission } from './notificationService.js';
import { notFound, forbidden, validationError } from '../errors/AppError.js';
import {
  AUDIT_ACTION,
  CREW_MESSAGE_AUDIENCE,
  CREW_MESSAGE_KIND,
  NOTIFICATION_EVENT,
  NOTIFICATION_PRIORITY,
  USER_STATUS,
} from '../constants/domain.js';
import { PERMISSIONS } from '../constants/permissions.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const str = (value) => (value ? String(value) : null);

const can = (actor, permission) => {
  const held = actor?.permissions;
  if (!held) return false;
  return typeof held.has === 'function' ? held.has(permission) : held.includes(permission);
};

/* -------------------------------------------------------------------------- */
/* Wording                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * What each kind says.
 *
 * Written here rather than sent from the device so that a school's families
 * never receive a half-typed sentence from a moving bus, and so the same
 * event reads the same way every time. The crew's own note is appended, not
 * substituted — their words are added to the school's, never instead of them.
 */
function wording({ kind, delayMinutes, note, bus, childName }) {
  const vehicle = bus ? `Bus ${bus}` : 'The bus';
  const late = delayMinutes ? `about ${delayMinutes} minutes` : 'a little';

  const COPY = {
    [CREW_MESSAGE_KIND.RUNNING_LATE]: {
      title: `${vehicle} is running late`,
      body: `${vehicle} is running ${late} behind. The children on board are fine.`,
      priority: NOTIFICATION_PRIORITY.NORMAL,
    },
    [CREW_MESSAGE_KIND.TRAFFIC]: {
      title: `${vehicle} is held up in traffic`,
      body: `${vehicle} is held up and expects to be ${late} behind.`,
      priority: NOTIFICATION_PRIORITY.NORMAL,
    },
    [CREW_MESSAGE_KIND.BREAKDOWN]: {
      title: `${vehicle} has broken down`,
      body: `${vehicle} has stopped with a fault. The children are safe and the school is arranging a replacement.`,
      priority: NOTIFICATION_PRIORITY.HIGH,
    },
    [CREW_MESSAGE_KIND.DIVERTED]: {
      title: `${vehicle} has been diverted`,
      body: `${vehicle} is taking a different route today. Stops may be reached later than usual.`,
      priority: NOTIFICATION_PRIORITY.NORMAL,
    },
    [CREW_MESSAGE_KIND.CHILD_NOT_AT_STOP]: {
      title: childName ? `${childName} was not at the stop` : 'A child was not at the stop',
      body: childName
        ? `${childName} was not waiting at the stop and has not boarded. Please contact the school office.`
        : 'A child was not waiting at the stop and has not boarded.',
      priority: NOTIFICATION_PRIORITY.HIGH,
    },
    [CREW_MESSAGE_KIND.ARRIVING_SOON]: {
      title: `${vehicle} is arriving shortly`,
      body: `${vehicle} is close to your stop.`,
      priority: NOTIFICATION_PRIORITY.NORMAL,
    },
    [CREW_MESSAGE_KIND.OTHER]: {
      title: `A message about ${vehicle.toLowerCase()}`,
      body: '',
      priority: NOTIFICATION_PRIORITY.NORMAL,
    },
  };

  const copy = COPY[kind] ?? COPY[CREW_MESSAGE_KIND.OTHER];
  const body = [copy.body, note].filter(Boolean).join(' ').trim();

  return { ...copy, body };
}

/* -------------------------------------------------------------------------- */
/* Who it reaches                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The crew on this trip, and nobody else.
 *
 * An administrator does **not** get to send one on their behalf. An
 * announcement is the office's instrument; this one says "the person with
 * your child is telling you something", and that sentence has to stay true.
 */
function assertCrewOnTrip(ctx, trip) {
  const staffId = ctx.actor?.staffId ? String(ctx.actor.staffId) : null;

  const isCrew =
    Boolean(staffId) &&
    (String(trip.driverId) === staffId || String(trip.caretakerId) === staffId);

  if (!isCrew) {
    throw forbidden('Only the crew on that trip can send a message about it.');
  }
}

/** The children on this run, from the frozen manifest. */
async function manifestStudentIds(ctx, tripId) {
  const rows = await TripStudent.find({ schoolId: oid(ctx.schoolId), tripId: oid(tripId) })
    .select('studentId')
    .lean();

  return rows.map((r) => r.studentId);
}

/** The guardians of those children, deduplicated. */
async function guardiansOfStudents(ctx, studentIds) {
  if (studentIds.length === 0) return [];

  const students = await Student.find({
    _id: { $in: studentIds },
    schoolId: oid(ctx.schoolId),
  })
    .select('parentUserIds')
    .lean();

  const parentIds = [...new Set(students.flatMap((s) => (s.parentUserIds ?? []).map(str)))];
  if (parentIds.length === 0) return [];

  const active = await User.find({
    _id: { $in: parentIds },
    schoolId: oid(ctx.schoolId),
    status: USER_STATUS.ACTIVE,
  })
    .select('_id')
    .lean();

  return active.map((u) => str(u._id));
}

/**
 * The class teachers of those children (`CA-11`).
 *
 * Upward, not outward: a caretaker reporting that a child is not where they
 * should be needs the person who will notice the empty desk, not a broadcast.
 */
async function classTeachersOfStudents(ctx, studentIds) {
  if (studentIds.length === 0) return [];

  const students = await Student.find({
    _id: { $in: studentIds },
    schoolId: oid(ctx.schoolId),
  })
    .select('classId')
    .lean();

  const classIds = [...new Set(students.map((s) => str(s.classId)).filter(Boolean))];
  if (classIds.length === 0) return [];

  const teachers = await Teacher.find({
    schoolId: oid(ctx.schoolId),
    assignments: { $elemMatch: { classId: { $in: classIds.map(oid) }, isClassTeacher: true } },
    userId: { $ne: null },
  })
    .select('userId')
    .lean();

  return [...new Set(teachers.map((t) => str(t.userId)).filter(Boolean))];
}

/**
 * The transport desk.
 *
 * By permission rather than by role, so a school that invents its own
 * operations role is reached without this list being edited — the same rule
 * and the same helper the notification fan-out uses, rather than a second
 * idea of who the office is.
 */
async function officeUsers(ctx) {
  const staff = await staffWithPermission(ctx.schoolId, PERMISSIONS.CREW_MESSAGE_VIEW);
  return staff.map((u) => str(u._id));
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Send one.
 *
 * @param {object} data
 * @param {string} data.kind
 * @param {string[]} data.audiences
 * @param {number} [data.delayMinutes]
 * @param {string} [data.note]
 * @param {string} [data.studentId] required for CHILD_NOT_AT_STOP
 */
export async function send(ctx, tripId, data, { req } = {}) {
  const trip = await Trip.findOne({ _id: oid(tripId), schoolId: oid(ctx.schoolId) })
    .populate('busId', 'fleetNumber')
    .lean();

  if (!trip) throw notFound('Trip');

  assertCrewOnTrip(ctx, trip);

  /*
   * A message about a child goes to that child's guardians, never to the
   * whole run. Telling thirty families that somebody's child is missing is
   * not an approved channel; it is a disclosure.
   */
  let child = null;
  if (data.kind === CREW_MESSAGE_KIND.CHILD_NOT_AT_STOP) {
    if (!data.studentId) {
      throw validationError({ studentId: 'Required.' }, 'Say which child.');
    }

    const onThisTrip = await TripStudent.exists({
      schoolId: oid(ctx.schoolId),
      tripId: trip._id,
      studentId: oid(data.studentId),
    });

    if (!onThisTrip) throw notFound('Student');

    child = await Student.findById(data.studentId).select('firstName lastName').lean();
  }

  const copy = wording({
    kind: data.kind,
    delayMinutes: data.delayMinutes,
    note: data.note,
    bus: trip.busId?.fleetNumber,
    childName: child ? `${child.firstName} ${child.lastName ?? ''}`.trim() : null,
  });

  if (!copy.body) {
    throw validationError(
      { note: 'Required for a message of this kind.' },
      'Add a line saying what to tell them.',
    );
  }

  /* Who ------------------------------------------------------------------- */

  const studentIds = child ? [oid(data.studentId)] : await manifestStudentIds(ctx, trip._id);
  const audiences = [...new Set(data.audiences)];
  const reach = {};
  const recipients = new Map();

  const add = (ids, audience) => {
    reach[audience] = ids.length;
    for (const id of ids) recipients.set(id, audience);
  };

  if (audiences.includes(CREW_MESSAGE_AUDIENCE.TRIP_PARENTS)) {
    add(await guardiansOfStudents(ctx, studentIds), CREW_MESSAGE_AUDIENCE.TRIP_PARENTS);
  }
  if (audiences.includes(CREW_MESSAGE_AUDIENCE.CLASS_TEACHERS)) {
    add(await classTeachersOfStudents(ctx, studentIds), CREW_MESSAGE_AUDIENCE.CLASS_TEACHERS);
  }
  if (audiences.includes(CREW_MESSAGE_AUDIENCE.OFFICE)) {
    add(await officeUsers(ctx), CREW_MESSAGE_AUDIENCE.OFFICE);
  }

  const message = await CrewMessage.create({
    schoolId: ctx.schoolId,
    tripId: trip._id,
    busId: trip.busId?._id ?? trip.busId ?? null,
    kind: data.kind,
    audiences,
    title: copy.title,
    body: copy.body,
    note: data.note,
    delayMinutes: data.delayMinutes ?? null,
    studentId: data.studentId ?? null,
    sentBy: ctx.actor.id,
    sentByName: ctx.actor.fullName ?? null,
    sentByRole: ctx.actor.role,
    reach,
  });

  await recordAudit({
    action: AUDIT_ACTION.CREW_MESSAGE_SENT,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'CrewMessage',
      id: message._id,
      publicId: message.publicId,
      label: copy.title,
    },
    context: { kind: data.kind, audiences, reach, tripId: trip.publicId },
  });

  if (recipients.size) {
    notify({
      event: NOTIFICATION_EVENT.CREW_MESSAGE,
      schoolId: String(ctx.schoolId),
      userIds: [...recipients.keys()],
      title: copy.title,
      body: copy.body,
      priority: copy.priority,
      tripId: String(trip._id),
      crewMessageId: message.publicId,
    });
  }

  return { ...message.toObject(), reached: recipients.size };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/** What has been said on one run. The crew see their own; the office sees all. */
export async function listForTrip(ctx, tripId) {
  const trip = await Trip.findOne({ _id: oid(tripId), schoolId: oid(ctx.schoolId) })
    .select('driverId caretakerId')
    .lean();

  if (!trip) throw notFound('Trip');

  if (!can(ctx.actor, PERMISSIONS.CREW_MESSAGE_VIEW)) throw notFound('Trip');

  // A crew member may read a trip's messages only while it is theirs.
  const staffId = ctx.actor?.staffId ? String(ctx.actor.staffId) : null;
  const isCrew =
    Boolean(staffId) &&
    (String(trip.driverId) === staffId || String(trip.caretakerId) === staffId);

  const isOffice = ctx.actor?.role !== 'DRIVER' && ctx.actor?.role !== 'CARETAKER';

  if (!isCrew && !isOffice) throw notFound('Trip');

  return CrewMessage.find({ schoolId: oid(ctx.schoolId), tripId: oid(tripId) })
    .sort({ sentAt: -1 })
    .lean();
}

/** The office's view: what crews have been telling families (`CA-08`). */
export function listRecent(ctx, { limit = 50 } = {}) {
  return CrewMessage.find({ schoolId: oid(ctx.schoolId) })
    .populate('busId', 'fleetNumber')
    .populate('studentId', 'firstName lastName')
    .sort({ sentAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();
}

export default { send, listForTrip, listRecent };
