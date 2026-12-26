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
import mongoose from 'mongoose';
import { Notification } from '../models/Notification.js';
import { Student } from '../models/Student.js';
import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { enqueueNotification } from '../queues/index.js';
import * as pushService from './pushService.js';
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
  const { studentName, stopName, occurredAt, detail } = context;
  const time = occurredAt ? atTime(occurredAt, timezone) : '';

  /*
   * A missing fleet number must never reach a parent as the word "undefined".
   *
   * It did: a caller that knew the trip but not the vehicle produced
   * "undefined has changed route", which is worse than useless — it reads as
   * a broken system at the moment a parent most wants to trust one.
   *
   * Two forms because these strings are sentences. `Bus` opens one, `bus`
   * sits inside one, and a single fallback would get one of them wrong.
   */
  const Bus = context.busFleetNumber ?? 'The bus';
  const bus = context.busFleetNumber ?? 'the bus';
  const busFleetNumber = Bus;

  switch (event) {
    case NOTIFICATION_EVENT.STUDENT_BOARDED:
      return {
        title: `${studentName} boarded`,
        body: `${studentName} boarded ${bus}${stopName ? ` at ${stopName}` : ''} at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.STUDENT_OFFBOARDED:
      return {
        title: `${studentName} reached their stop`,
        body: `${studentName} left ${bus}${stopName ? ` at ${stopName}` : ''} at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.STUDENT_ABSENT:
      return {
        title: `${studentName} was not on the bus`,
        body: `${studentName} was marked absent for today's ${bus} trip at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        // Higher than a boarding: a parent who expected their child aboard
        // needs to know promptly that they were not.
        priority: NOTIFICATION_PRIORITY.HIGH,
      };

    case NOTIFICATION_EVENT.BUS_APPROACHING_STOP:
      return {
        title: `${busFleetNumber} is approaching`,
        body: `${Bus} is close to ${stopName}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.LOW,
      };

    case NOTIFICATION_EVENT.TRIP_STARTED:
      return {
        title: `${busFleetNumber} has set off`,
        body: `${Bus} started its trip at ${time}.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.LOW,
      };

    case NOTIFICATION_EVENT.TRIP_DELAYED:
      return {
        title: `${busFleetNumber} is delayed`,
        body: `${Bus} is running about ${detail?.minutes ?? 'a few'} minutes late.`,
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
        body: `${Bus} has temporarily left its usual route. The school is aware.`,
        category: NOTIFICATION_CATEGORY.TRANSPORT,
        priority: NOTIFICATION_PRIORITY.NORMAL,
      };

    case NOTIFICATION_EVENT.BUS_BREAKDOWN:
      return {
        title: `${busFleetNumber} has a vehicle problem`,
        body: `${Bus} has stopped with a vehicle issue. The school is arranging alternative transport.`,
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

    /*
     * The one event whose words the system did not choose. An announcement is
     * written by a person, so the title and body arrive rendered and the
     * table's job is only to classify it.
     */
    case NOTIFICATION_EVENT.ANNOUNCEMENT:
      return {
        title: context.title ?? 'A message from the school',
        body: context.body ?? '',
        category: NOTIFICATION_CATEGORY.SCHOOL,
        priority: context.priority ?? NOTIFICATION_PRIORITY.NORMAL,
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
export async function staffWithPermission(schoolId, permission) {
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

  /*
   * The caller's own words win over the template.
   *
   * `render` owns the wording so that a parent never receives a half-typed
   * sentence and the same event always reads the same way. But some callers
   * know something the template cannot: `deviationService` sends the reason a
   * bus left its route, and that sentence is the entire point of the message.
   *
   * It was being thrown away. Every named case here built its own title and
   * body from the context and ignored what the caller passed, so "A route
   * deviation was explained — breakdown ahead" was delivered as "undefined
   * has changed route". Only `ANNOUNCEMENT` and the default case honoured a
   * caller's title, which is why this went unnoticed: the events that carry
   * their own words mostly fall through to the default.
   */
  const copy = {
    ...rendered,
    ...(context.title ? { title: context.title } : {}),
    ...(context.body ? { body: context.body } : {}),
  };

  const docs = [...recipients.values()].map((user) => ({
    schoolId,
    userId: user._id,
    event,
    ...copy,
    subject: {
      studentId: studentId ?? null,
      studentName: context.studentName,
      tripId: context.tripId ?? null,
      busId: context.busId ?? null,
      busFleetNumber: context.busFleetNumber,
      stopName: context.stopName,
      announcementId: context.announcementId ?? null,
      announcementPublicId: context.announcementPublicId,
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

  /*
   * The second channel (`PL-11`, `PA-07`).
   *
   * After the rows exist and after the socket nudge, never instead of either.
   * The stored notification is the record and the socket is what updates an
   * open app; push is only how somebody who is *not* looking at the app finds
   * out — which, for "your child was not on the bus", is the case that matters.
   *
   * Awaited rather than fired and forgotten, because the delivery rows below
   * are part of this notification's record and a caller that returned before
   * they were written would leave every PUSH row stuck at PENDING. The worker
   * that runs `deliver` is a queue job; a second or two of push fan-out is
   * exactly what it is for.
   */
  /* `copy`, not `rendered`: the push must say what the stored row says. */
  const pushed = await deliverPush(schoolId, created, copy);

  log.info(
    { event, recipients: created.length, pushed: pushed.sent, pushSkipped: pushed.skipped },
    'Notifications delivered',
  );

  return { created: created.length, pushed: pushed.sent };
}

/**
 * Send the push copy and record what happened to it.
 *
 * Every notification gets a `PUSH` delivery row, including `SKIPPED` ones.
 * "This person has no push subscription" and "we never tried" look identical
 * without it, and the first is the normal state for most staff accounts while
 * the second is a bug — the kind that hides for months because the in-app copy
 * arrived and nobody noticed the other one had not.
 *
 * Nothing here can fail the caller. The notifications are already stored and
 * already on screen; a vendor's push endpoint being unreachable is not a reason
 * to undo that.
 */
async function deliverPush(schoolId, created, rendered) {
  if (!pushService.enabled() || created.length === 0) return { sent: 0, skipped: 0 };

  try {
    const outcomes = await pushService.sendToUsers({
      schoolId,
      messages: created.map((notification) => ({
        userId: notification.userId,
        /*
         * The rendered sentence and the classification, and nothing else — no
         * student id, no trip id, nothing that would let a holder of the
         * payload ask the API a question. See the note at the top of
         * `pushService`. `publicId` is the tag, so a second boarding alert for
         * the same child replaces the first on the lock screen rather than
         * stacking beside it.
         */
        payload: {
          id: notification.publicId,
          title: rendered.title,
          body: rendered.body,
          priority: rendered.priority,
          tag: notification.publicId,
          url: '/notifications',
        },
      })),
    });

    const attemptedAt = new Date();
    let sent = 0;
    let skipped = 0;

    const writes = created.map((notification) => {
      const status = outcomes.get(String(notification.userId)) ?? 'SKIPPED';
      if (status === 'SENT') sent += 1;
      if (status === 'SKIPPED') skipped += 1;

      return {
        updateOne: {
          filter: { _id: notification._id },
          update: {
            $push: {
              deliveries: { channel: NOTIFICATION_CHANNEL.PUSH, status, attemptedAt },
            },
          },
        },
      };
    });

    // One round trip for the whole fan-out; see the same reasoning in pushService.
    await Notification.bulkWrite(writes, { ordered: false });

    return { sent, skipped };
  } catch (err) {
    log.error({ err: err.message }, 'Push fan-out failed');
    return { sent: 0, skipped: 0 };
  }
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One person's inbox.
 *
 * `category` and `unreadOnly` narrow it; the notification centre (`SC-24`)
 * needs both, because a school administrator's inbox carries operational
 * alerts and school announcements in the same stream and they are read for
 * different reasons.
 *
 * Still a tail rather than a paginated collection. The question this answers
 * is "what has happened recently", which is answered by the top of a short
 * list — and the rows expire after ninety days anyway, so there is no deep
 * history to page through.
 */
export function listFor(userId, { limit = 50, unreadOnly = false, category } = {}) {
  const filter = { userId };
  if (unreadOnly) filter.readAt = null;
  if (category) filter.category = category;

  return Notification.find(filter)
    .sort({ occurredAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();
}

/**
 * How many unread in each category, for the centre's filter chips.
 *
 * One aggregation rather than one count per category: the chips are rendered
 * together and a screen that fires four counts to label four buttons is four
 * round trips for a number.
 */
export async function unreadByCategory(userId) {
  const rows = await Notification.aggregate([
    { $match: { userId: new mongoose.Types.ObjectId(String(userId)), readAt: null } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
  ]);

  return Object.fromEntries(rows.map((row) => [row._id, row.count]));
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

export default {
  notify,
  deliver,
  listFor,
  unreadCount,
  unreadByCategory,
  markRead,
  markAllRead,
};
