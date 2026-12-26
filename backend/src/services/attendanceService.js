/**
 * Boarding, offboarding and absence (ADR-007, docs/WORKFLOWS.md §1–2).
 *
 * Every write here is idempotent, because the crew app is used offline on a
 * moving bus and retries. A caretaker taps ONBOARD three times over a bump in
 * the road; the device queues an event and resends it when signal returns.
 * Either way the same `clientEventId` arrives more than once, and a duplicate
 * boarding event would corrupt the count that end-of-trip reconciliation
 * depends on — the manifest would say four children aboard when three are.
 *
 * The guarantee is enforced by a unique index rather than by a read-then-write
 * check, because two retries can race: both would see no existing event and
 * both would insert. Letting the index reject the second and treating that
 * rejection as success is the only version that holds under concurrency.
 *
 * Every write runs in a transaction so the immutable event and the derived
 * manifest row either both land or neither does.
 */
import { AttendanceEvent } from '../models/AttendanceEvent.js';
import { TripStudent } from '../models/TripStudent.js';
import { Trip } from '../models/Trip.js';
import { RouteStop } from '../models/RouteStop.js';
import { recordAudit } from './auditService.js';
import { assertMayWorkManifest } from './crewAuthority.js';
import { notify } from './notificationService.js';
import {
  AppError,
  notFound,
  conflict,
  studentNotAssigned,
  tripNotActive,
  forbidden,
} from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import {
  ATTENDANCE_EVENT,
  MANIFEST_STATUS,
  AUDIT_ACTION,
  NOTIFICATION_EVENT,
  isTripActive,
} from '../constants/domain.js';
import { toPoint } from '../utils/geo.js';
import { logger } from '../config/logger.js';
import { inTransaction } from '../utils/transaction.js';

const log = logger.child({ module: 'attendance' });


const isDuplicateKey = (err) => err?.code === 11000;

/* -------------------------------------------------------------------------- */
/* Recording an event                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The shared path for all three event types.
 *
 * @param {object} params
 * @param {string} params.tripId
 * @param {string} params.studentId
 * @param {string} params.eventType     one of ATTENDANCE_EVENT
 * @param {string} params.clientEventId device-generated idempotency key
 * @param {{lat:number,lng:number}} [params.location]
 * @param {Date}   [params.occurredAt]  when the device says it happened
 * @param {boolean}[params.syncedOffline]
 */
async function record(ctx, params, { req } = {}) {
  const {
    tripId,
    studentId,
    eventType,
    clientEventId,
    location,
    locationAccuracy,
    occurredAt,
    stopId,
    reason,
    notes,
    deviceId,
    syncedOffline = false,
  } = params;

  /*
   * Check for a replay before opening a transaction. This is an optimisation,
   * not the guarantee — the unique index below is what actually holds under a
   * race. Most duplicates are plain retries and resolve here cheaply.
   */
  const existing = await AttendanceEvent.findOne({
    schoolId: ctx.schoolId,
    clientEventId,
  }).lean();

  if (existing) {
    return { event: existing, duplicate: true };
  }

  return inTransaction(async (session) => {
    const trip = await Trip.findOne({ _id: tripId, schoolId: ctx.schoolId })
      .select('status busId publicId tripType crewMode driverId')
      .populate('busId', 'fleetNumber')
      .session(session)
      .lean();

    // `busId` is populated for the message; everything below wants the id.
    const busFleetNumber = trip?.busId?.fleetNumber ?? null;
    if (trip?.busId?._id) trip.busId = trip.busId._id;

    if (!trip) throw notFound('Trip');

    /*
     * A driver may only do this on a vehicle that carries nobody else, and only
     * on their own run. Checked here rather than on the route because the route
     * does not know which trip is being written to — see `crewAuthority.js`.
     */
    assertMayWorkManifest(ctx, trip);

    /*
     * Re-check for a replay inside the transaction, and before the manifest
     * state check below.
     *
     * Order matters here. Three concurrent retries of the same tap serialise:
     * the first commits a boarding and sets the manifest row to ONBOARD, and
     * the others then see that row and would throw STUDENT_ALREADY_ONBOARD —
     * reporting a conflict for what is simply the same request arriving twice.
     * Looking for the event first makes a replay resolve as a duplicate, which
     * is what idempotent means.
     */
    const replay = await AttendanceEvent.findOne({ schoolId: ctx.schoolId, clientEventId })
      .session(session)
      .lean();

    if (replay) {
      return { event: replay, duplicate: true };
    }

    /*
     * Attendance can only be recorded against a running trip. An offline event
     * arriving after the trip was completed is still rejected: completion was a
     * deliberate act that reconciled the manifest, and accepting a late
     * boarding would silently invalidate it.
     */
    if (!isTripActive(trip.status)) {
      throw tripNotActive(trip.status);
    }

    const manifestRow = await TripStudent.findOne({ tripId: trip._id, studentId })
      .session(session)
      .lean();

    if (!manifestRow) throw studentNotAssigned();

    assertTransitionAllowed(manifestRow.status, eventType);

    const eventStopId = stopId ?? defaultStopFor(eventType, manifestRow);

    const stop = eventStopId
      ? await RouteStop.findById(eventStopId).select('name').session(session).lean()
      : null;
    const stopName = stop?.name ?? null;

    const eventDoc = {
      schoolId: ctx.schoolId,
      tripId: trip._id,
      studentId,
      busId: trip.busId,
      eventType,
      stopId: eventStopId,
      // Never trust the device clock alone; both times are kept.
      occurredAt: occurredAt ? new Date(occurredAt) : new Date(),
      recordedAt: new Date(),
      location: location ? toPoint(location.lat, location.lng) : undefined,
      locationAccuracy,
      recordedBy: req?.user?.id,
      recordedByName: req?.user?.fullName,
      deviceId,
      clientEventId,
      syncedOffline,
      reason,
      notes,
    };

    let event;
    try {
      [event] = await AttendanceEvent.create([eventDoc], session ? { session, ordered: true } : {});
    } catch (err) {
      /*
       * Two retries raced and the index rejected the loser. That is the system
       * working: return the event the winner created. A replay must produce the
       * same outcome as the original, not an error.
       */
      if (isDuplicateKey(err)) {
        const winner = await AttendanceEvent.findOne({
          schoolId: ctx.schoolId,
          clientEventId,
        }).lean();

        if (winner) {
          log.info({ clientEventId }, 'Duplicate attendance event collapsed');
          return { event: winner, duplicate: true };
        }
      }
      throw err;
    }

    await applyToManifest(trip, manifestRow, event, session, req);

    await recordAudit({
      action: auditActionFor(eventType),
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Student', id: studentId, label: manifestRow.studentName },
      context: {
        trip: trip.publicId,
        tripType: trip.tripType,
        eventType,
        stopId: eventDoc.stopId ? String(eventDoc.stopId) : null,
        syncedOffline,
      },
      session,
    });

    /*
     * docs/WORKFLOWS.md §1: the boarding event is saved and the notification is
     * *queued*. Queued, not sent — a caretaker tapping a name on a moving bus
     * must get their confirmation in milliseconds, not after a push service has
     * been contacted for each of a child's guardians.
     *
     * Only this child's guardians are told. Telling the bus would tell one
     * family where another family's child is.
     */
    notify({
      event: notificationEventFor(eventType),
      schoolId: ctx.schoolId,
      studentId: String(studentId),
      studentName: manifestRow.studentName,
      tripId: String(trip._id),
      busId: String(trip.busId),
      busFleetNumber: busFleetNumber ?? undefined,
      stopName: stopName ?? undefined,
      occurredAt: eventDoc.occurredAt,
    });

    return { event: event.toObject(), duplicate: false };
  });
}

/**
 * Guard the per-student state machine.
 *
 * A child cannot board twice without leaving, cannot leave without boarding,
 * and cannot be marked absent after boarding. Each of those would make the
 * reconciliation count wrong in a different way.
 */
function assertTransitionAllowed(current, eventType) {
  if (eventType === ATTENDANCE_EVENT.ONBOARD) {
    if (current === MANIFEST_STATUS.ONBOARD) {
      throw new AppError(
        ERROR_CODES.STUDENT_ALREADY_ONBOARD,
        'That student is already marked on board.',
      );
    }
    if (current === MANIFEST_STATUS.ABSENT) {
      throw conflict('That student was marked absent. Clear the absence first.');
    }
    return;
  }

  if (eventType === ATTENDANCE_EVENT.OFFBOARD) {
    if (current !== MANIFEST_STATUS.ONBOARD) {
      throw new AppError(
        ERROR_CODES.STUDENT_NOT_ONBOARD,
        'That student is not marked on board, so they cannot be dropped off.',
      );
    }
    return;
  }

  if (eventType === ATTENDANCE_EVENT.ABSENT && current === MANIFEST_STATUS.ONBOARD) {
    throw conflict('That student is already on board and cannot be marked absent.');
  }
}

/** Boarding happens at the pickup stop, dropping off at the drop stop. */
const defaultStopFor = (eventType, manifestRow) =>
  eventType === ATTENDANCE_EVENT.ONBOARD ? manifestRow.pickupStopId : manifestRow.dropStopId;

const notificationEventFor = (eventType) =>
  ({
    [ATTENDANCE_EVENT.ONBOARD]: NOTIFICATION_EVENT.STUDENT_BOARDED,
    [ATTENDANCE_EVENT.OFFBOARD]: NOTIFICATION_EVENT.STUDENT_OFFBOARDED,
    [ATTENDANCE_EVENT.ABSENT]: NOTIFICATION_EVENT.STUDENT_ABSENT,
  })[eventType];

const auditActionFor = (eventType) =>
  ({
    [ATTENDANCE_EVENT.ONBOARD]: AUDIT_ACTION.STUDENT_BOARDED,
    [ATTENDANCE_EVENT.OFFBOARD]: AUDIT_ACTION.STUDENT_OFFBOARDED,
    [ATTENDANCE_EVENT.ABSENT]: AUDIT_ACTION.STUDENT_MARKED_ABSENT,
  })[eventType];

/** Project the immutable event onto the manifest row and the trip timeline. */
async function applyToManifest(trip, manifestRow, event, session, req) {
  const update = { lastUpdatedBy: req?.user?.id };

  if (event.eventType === ATTENDANCE_EVENT.ONBOARD) {
    Object.assign(update, {
      status: MANIFEST_STATUS.ONBOARD,
      boardedAt: event.occurredAt,
      boardedStopId: event.stopId,
      boardedLocation: event.location,
    });
  } else if (event.eventType === ATTENDANCE_EVENT.OFFBOARD) {
    Object.assign(update, {
      status: MANIFEST_STATUS.OFFBOARD,
      offboardedAt: event.occurredAt,
      offboardedStopId: event.stopId,
      offboardedLocation: event.location,
    });
  } else {
    Object.assign(update, {
      status: MANIFEST_STATUS.ABSENT,
      markedAbsentAt: event.occurredAt,
      absenceReason: event.reason,
    });
  }

  await TripStudent.updateOne({ _id: manifestRow._id }, { $set: update }, { session });

  const verb = {
    [ATTENDANCE_EVENT.ONBOARD]: 'boarded',
    [ATTENDANCE_EVENT.OFFBOARD]: 'was dropped off',
    [ATTENDANCE_EVENT.ABSENT]: 'was marked absent',
  }[event.eventType];

  await Trip.updateOne(
    { _id: trip._id },
    {
      $push: {
        timeline: {
          at: event.occurredAt,
          type: event.eventType,
          message: `${manifestRow.studentName} ${verb}`,
          actorId: event.recordedBy,
          actorName: event.recordedByName,
          stopId: event.stopId,
          studentId: event.studentId,
          location: event.location,
        },
      },
    },
    { session },
  );
}

/* -------------------------------------------------------------------------- */
/* Public operations                                                          */
/* -------------------------------------------------------------------------- */

export const markBoarded = (ctx, params, options) =>
  record(ctx, { ...params, eventType: ATTENDANCE_EVENT.ONBOARD }, options);

export const markOffboarded = (ctx, params, options) =>
  record(ctx, { ...params, eventType: ATTENDANCE_EVENT.OFFBOARD }, options);

export const markAbsent = (ctx, params, options) =>
  record(ctx, { ...params, eventType: ATTENDANCE_EVENT.ABSENT }, options);

/* -------------------------------------------------------------------------- */
/* Offline synchronisation                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Accept a batch of events queued while the device was offline.
 *
 * Processed one at a time, with a result per event, because a batch is not
 * all-or-nothing: if three events are fine and one names a student who was
 * removed from the manifest, the three should still be recorded. Returning a
 * per-event outcome lets the device clear what landed and keep what did not.
 *
 * `duplicate` is reported as success. The device cannot know whether its
 * earlier attempt reached us, so resending is correct behaviour and must not
 * look like an error.
 */
export async function syncOfflineEvents(ctx, events, { req } = {}) {
  const results = [];

  for (const submitted of events) {
    try {
      const { event, duplicate } = await record(
        ctx,
        { ...submitted, syncedOffline: true },
        { req },
      );

      results.push({
        clientEventId: submitted.clientEventId,
        status: duplicate ? 'duplicate' : 'recorded',
        eventId: String(event._id),
      });
    } catch (err) {
      /*
       * A rejected event is reported, not retried. The device should stop
       * resending something the server will never accept — a boarding for a
       * trip that has since been completed, for instance — and surface it to
       * the caretaker instead.
       */
      results.push({
        clientEventId: submitted.clientEventId,
        status: 'rejected',
        code: err.code ?? ERROR_CODES.INTERNAL_ERROR,
        message: err.isOperational ? err.message : 'Could not record this event.',
      });

      if (!err.isOperational) {
        log.error({ err: err.message, clientEventId: submitted.clientEventId }, 'Offline sync failed');
      }
    }
  }

  const summary = results.reduce(
    (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
    {},
  );

  log.info({ ...summary, total: results.length }, 'Offline attendance batch processed');

  return { results, summary };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/** Every attendance event for a trip, in order. The trip's attendance record. */
export function tripEvents(ctx, tripId) {
  /*
   * The same boundary the trip manifest sits behind.
   *
   * A contractor administrator holds `trip.view`, which is what this endpoint
   * is gated on, and these events name children and the stops they got off
   * at. They hold no student permission anywhere else in the product; this
   * read was the way round that.
   */
  if (ctx.scope?.contractorId) {
    throw forbidden('Attendance records are not available to contractors.');
  }

  return AttendanceEvent.find({ schoolId: ctx.schoolId, tripId })
    .sort({ occurredAt: 1 })
    .lean();
}

/**
 * A child's attendance history.
 *
 * What a parent sees as "transport history", and what a school produces when
 * asked about a specific morning.
 */
export function studentHistory(ctx, studentId, { limit = 50 } = {}) {
  return AttendanceEvent.find({ schoolId: ctx.schoolId, studentId })
    .populate('tripId', 'publicId tripType serviceDate')
    .populate('stopId', 'name')
    .populate('busId', 'fleetNumber')
    .sort({ occurredAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();
}

export default {
  markBoarded,
  markOffboarded,
  markAbsent,
  syncOfflineEvents,
  tripEvents,
  studentHistory,
};
