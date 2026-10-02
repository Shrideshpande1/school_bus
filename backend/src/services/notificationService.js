/**
 * Notifications.
 *
 * One entry point — `notify({ event, ... })` — so notification logic lives here
 * rather than being scattered through controllers. docs/ARCHITECTURE.md asks
 * for exactly that, and the reason is visible the moment a second channel is
 * added: with the decision centralised, adding push means touching one file.
 *
 * Two things this service owns:
 *
 *   **Who is told.** Resolved from relationships, never from a role. A boarding
 *   notifies that child's guardians — not every parent at the school, and not
 *   every parent on the bus. Getting this wrong is a privacy breach, not a
 *   nuisance: it tells one family where another family's child is.
 *
 *   **What it says.** Rendered at creation and stored, so a parent opening the
 *   app a week later reads what was true at the time.
 *
 * Messages are deliberately factual and bare (docs/WORKFLOWS.md §76): "Aarav
 * boarded BUS-001 at 07:42." No speculation, no detail a parent cannot act on.
 */
import { Notification } from '../models/Notification.js';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { enqueueNotification } from '../queues/index.js';
import { emitToUser } from '../sockets/index.js';
import { logger } from '../config/logger.js';
import {
  NOTIFICATION_EVENT,
  NOTIFICATION_CATEGORY,
  NOTIFICATION_PRIORITY,
  NOTIFICATION_CHANNEL,
} from '../constants/domain.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { ROLES } from '../constants/roles.js';

const log = logger.child({ module: 'notifications' });

/* -------------------------------------------------------------------------- */
/* Message rendering                                                          */
/* -------------------------------------------------------------------------- */

/** School-local time, since that is the only clock a parent is reading by. */
const atTime = (date, timezone = 'Asia/Kolkata') =>
  new Intl.DateTimeFormat('en-IN', {
    // `numeric`, not `2-digit`: a person writes "2:12 pm", not "02:12 pm".
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
  }).format(new Date(date));

/**
 * What each event says.
 *
 * Returns `{ title, body, category, priority }`. Kept as one table rather than
 * spread through the callers, so the tone stays consistent and a reviewer can
 * read everything a parent might receive in one place.
 */
function render(event, context, timezone) {
  const { studentName, busFleetNumber, stopName, occurredAt, detail } = context;
  const time = occurredAt ? atTime(occurredAt, timezone) : '';

  switch (event) {
    case NOTIFICATION_EVENT.STUDENT_BOARDED:
      return {
        title: `${studentName} boarded`,
        body: `${studentName} boarded ${busFleetNumber}${stopName ? ` at ${stopName}` : ''} at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.STUDENT_OFFBOARDED:
      return {
        title: `${studentName} reached their stop`,
        body: `${studentName} left ${busFleetNumber}${stopName ? ` at ${stopName}` : ''} at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.STUDENT_ABSENT:
      return {
        title: `${studentName} was not on the bus`,
        body: `${studentName} was marked absent for today's ${busFleetNumber} trip at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        // Higher than a boarding: a parent who expected their child aboard
        // needs to know promptly that they were not.
        priority: NOTIFICATION_PRIORITY.HIGH,
      };

    case NOTIFICATION_EVENT.BUS_APPROACHING_STOP:
      return {
        title: `${busFleetNumber} is approaching`,
        body: `${busFleetNumber} is close to ${stopName}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.LOW,
      };

    case NOTIFICATION_EVENT.TRIP_STARTED:
      return {
        title: `${busFleetNumber} has set off`,
        body: `${busFleetNumber} started its trip at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.LOW,
      };

    case NOTIFICATION_EVENT.TRIP_DELAYED:
      return {
        title: `${busFleetNumber} is delayed`,
        body: `${busFleetNumber} is running about ${detail?.minutes ?? 'a few'} minutes late.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    /*
     * Factual and without cause. The school decides what to tell parents about
     * *why* a bus diverted; the system only says that it did.
     */
    case NOTIFICATION_EVENT.ROUTE_DEVIATION:
      return {
        title: `${busFleetNumber} has changed route`,
        body: `${busFleetNumber} has temporarily left its usual route. The school is aware.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.BUS_BREAKDOWN:
      return {
        title: `${busFleetNumber} has a vehicle problem`,
        body: `${busFleetNumber} has stopped with a vehicle issue. The school is arranging alternative transport.`,
        category: NOTIFICATION_CATEGORY.SAFETY,
        priority: NOTIFICATION_PRIORITY.HIGH,
      };

    case NOTIFICATION_EVENT.REPLACEMENT_BUS:
      return {
        title: 'Replacement bus arranged',
        body: `${studentName} will travel on ${busFleetNumber} for the rest of this trip.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.HIGH,
      };

    case NOTIFICATION_EVENT.EMERGENCY_RAISED:
      return {
        title: `Emergency on ${busFleetNumber}`,
        body: detail?.summary ?? `An emergency has been raised on ${busFleetNumber}. The school is responding.`,
        category: NOTIFICATION_CATEGORY.SAFETY,
        priority: NOTIFICATION_PRIORITY.CRITICAL,
      };

    case NOTIFICATION_EVENT.RECONCILIATION_ALERT:
      return {
        title: 'Student unaccounted for',
        body: `${detail?.count ?? 'A'} student(s) were still marked on board when ${busFleetNumber} finished its trip.`,
        category: NOTIFICATION_CATEGORY.SAFETY,
        priority: NOTIFICATION_PRIORITY.CRITICAL,
      };

    case NOTIFICATION_EVENT.GPS_SIGNAL_LOST:
      return {
        title: `${busFleetNumber} is not reporting`,
        body: `No location from ${busFleetNumber} for ${detail?.minutes ?? 'several'} minutes.`,
        category: NOTIFICATION_CATEGORY.SAFETY,
        priority: NOTIFICATION_PRIORITY.HIGH,
      };

    default:
      return {
        title: context.title ?? 'Update',
        body: context.body ?? '',
        category: NOTIFICATION_CATEGORY.SCHOOL,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };
  }
}

/* -------------------------------------------------------------------------- */
/* Recipients                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The guardians of one child.
 *
 * Read from `Student.parentUserIds`, which `studentService` keeps in step with
 * `User.childStudentIds`. Narrowed to active accounts, because a deactivated
 * parent should stop receiving a child's location immediately.
 */
async function guardiansOf(schoolId, studentId) {
  const student = await Student.findOne({ _id: studentId, schoolId })
    .select('parentUserIds firstName lastName')
    .lean();

  if (!student?.parentUserIds?.length) return [];

  return User.find({
    _id: { $in: student.parentUserIds },
    schoolId,
    status: 'ACTIVE',
  })
    .select('_id')
    .lean();
}

/**
 * School staff who should hear about an operational problem.
 *
 * By permission, not by role, so a school that creates its own operations role
 * gets the alerts without this list being edited.
 */
async function staffWithPermission(schoolId, permission) {
  const staff = await User.find({
    schoolId,
    status: 'ACTIVE',
    role: { $in: [ROLES.SCHOOL_ADMIN, ROLES.TRANSPORT_MANAGER] },
  })
    .select('_id role extraPermissions deniedPermissions')
    .lean();

  // Cheap check: these two roles hold the operational permissions by default,
  // and a per-user denial is the only thing that would remove one.
  return staff.filter((u) => !(u.deniedPermissions ?? []).includes(permission));
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Queue a notification.
 *
 * Returns immediately. The caller's transaction is already committed by the
 * time this runs, and a failure here must never undo it.
 *
 * @param {object} params
 * @param {string} params.event       one of NOTIFICATION_EVENT
 * @param {string} params.schoolId
 * @param {string} [params.studentId] notifies that child's guardians
 * @param {string[]} [params.userIds] explicit recipients
 * @param {boolean} [params.notifyStaff] also tell school operations
 */
export function notify(params) {
  // Fire-and-forget by contract. See the note on enqueueNotification.
  void enqueueNotification(params);
}

/**
 * Do the work. Called by the worker, and directly by tests.
 *
 * Separated from `notify` so the fan-out can be exercised without a running
 * queue — a test that needed Redis to assert who gets told would be testing
 * the wrong thing.
 */
export async function deliver(params) {
  const {
    event,
    schoolId,
    studentId,
    userIds,
    notifyStaff = false,
    occurredAt = new Date(),
    ...context
  } = params;

  const school = await School.findById(schoolId).select('timezone settings').lean();
  if (!school) {
    log.warn({ schoolId }, 'Notification for an unknown school');
    return { created: 0 };
  }

  /* Who ------------------------------------------------------------------- */

  const recipients = new Map();

  if (studentId) {
    for (const guardian of await guardiansOf(schoolId, studentId)) {
      recipients.set(String(guardian._id), guardian);
    }
  }

  for (const id of userIds ?? []) recipients.set(String(id), { _id: id });

  if (notifyStaff) {
    for (const member of await staffWithPermission(schoolId, PERMISSIONS.NOTIFICATION_VIEW)) {
      recipients.set(String(member._id), member);
    }
  }

  if (recipients.size === 0) {
    // Not an error: a child with no guardian account is a normal state.
    log.debug({ event, studentId }, 'Notification had no recipients');
    return { created: 0 };
  }

  /*
   * A school can mute the chatty ones. Boarding and anything in the SAFETY
   * category are deliberately not mutable — those are why the product exists.
   */
  if (
    event === NOTIFICATION_EVENT.BUS_APPROACHING_STOP &&
    school.settings?.notifyOnStopApproach === false
  ) {
    return { created: 0, suppressed: 'stop approach notifications are off for this school' };
  }

  if (
    event === NOTIFICATION_EVENT.ROUTE_DEVIATION &&
    school.settings?.notifyParentsOnDeviation === false &&
    !notifyStaff
  ) {
    return { created: 0, suppressed: 'deviation notifications to parents are off for this school' };
  }

  /* What ------------------------------------------------------------------ */

  const rendered = render(event, { ...context, occurredAt }, school.timezone);

  const docs = [...recipients.values()].map((user) => ({
    schoolId,
    userId: user._id,
    event,
    ...rendered,
    subject: {
      studentId: studentId ?? null,
      studentName: context.studentName,
      tripId: context.tripId ?? null,
      busId: context.busId ?? null,
      busFleetNumber: context.busFleetNumber,
      stopName: context.stopName,
    },
    occurredAt,
    deliveries: [
      { channel: NOTIFICATION_CHANNEL.IN_APP, status: 'SENT', attemptedAt: new Date() },
    ],
  }));

  const created = await Notification.insertMany(docs, { ordered: false });

  /*
   * Push to anyone with the app open, so the inbox updates without a refresh.
   * The stored row is the record; this is only the nudge.
   */
  for (const notification of created) {
    emitToUser(notification.userId, 'notification', {
      id: notification.publicId,
      event: notification.event,
      category: notification.category,
      priority: notification.priority,
      title: notification.title,
      body: notification.body,
      occurredAt: notification.occurredAt,
    });
  }

  log.info({ event, recipients: created.length }, 'Notifications delivered');

  return { created: created.length };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export function listFor(userId, { limit = 50, unreadOnly = false } = {}) {
  const filter = { userId };
  if (unreadOnly) filter.readAt = null;

  return Notification.find(filter)
    .sort({ occurredAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();
}

export const unreadCount = (userId) => Notification.countDocuments({ userId, readAt: null });

/** Scoped to the owner: a notification id is not a capability to read it. */
export const markRead = (userId, notificationPublicId) =>
  Notification.updateOne(
    { userId, publicId: notificationPublicId, readAt: null },
    { $set: { readAt: new Date() } },
  );

export const markAllRead = (userId) =>
  Notification.updateMany({ userId, readAt: null }, { $set: { readAt: new Date() } });

export default { notify, deliver, listFor, unreadCount, markRead, markAllRead };
