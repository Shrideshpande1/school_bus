/**
 * Trips (ADR-004, docs/WORKFLOWS.md).
 *
 * Three rules this file exists to enforce, in order of how much they matter:
 *
 *   1. A trip cannot complete while a child is still marked ONBOARD. It blocks,
 *      and clearing it needs an authorized override with a reason. A silent
 *      completion is how a child gets left on a bus.
 *
 *   2. Status changes go through the transition table. A completed trip cannot
 *      become active again, so a replayed mobile request cannot resurrect
 *      yesterday's run.
 *
 *   3. A trip cannot start until the vehicle checklist is complete, when the
 *      school requires one.
 */
import mongoose from 'mongoose';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Bus } from '../models/Bus.js';
import { Route } from '../models/Route.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { School } from '../models/School.js';
import { RouteStop } from '../models/RouteStop.js';
import { studentsOnBus } from './transportAssignmentService.js';
import { isTransportHoliday } from './calendarService.js';
import { fleetReadiness } from './dayReadinessService.js';
import { recordAudit } from './auditService.js';
import { mayWorkManifest } from './crewAuthority.js';
import { AppError, notFound, conflict, invalidTripTransition, reconciliationIncomplete } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import {
  TRIP_STATUS,
  TRIP_TYPE,
  MANIFEST_STATUS,
  BUS_STATUS,
  CHECKLIST_ITEMS,
  CREW_MODE,
  AUDIT_ACTION,
  canTransition,
} from '../constants/domain.js';
import { supportsTransactions } from '../config/db.js';
import { toPoint } from '../utils/geo.js';
import { wallClockToUtc, localCalendarDate } from '../utils/clock.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'trips' });

/** Calendar day at UTC midnight, so a day's trips group regardless of timezone. */
export const toServiceDate = (value = new Date()) => {
  const d = new Date(value);
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

async function inTransaction(fn) {
  if (!(await supportsTransactions())) return fn(null);

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export async function listTrips(ctx, { serviceDate, status, busId, tripType, limit = 50 } = {}) {
  const filter = { schoolId: ctx.schoolId };

  if (serviceDate) {
    const day = toServiceDate(serviceDate);

    /*
     * Looking at a day brings it into being (`ensureDayTrips`).
     *
     * Only forwards. Provisioning a past date would manufacture a morning
     * that never ran, complete with a manifest of children who were never on
     * a bus, and that fiction would then be reported on. A day that was
     * missed stays missed.
     */
    if (day.getTime() >= toServiceDate().getTime()) {
      await ensureDayTrips(ctx, { serviceDate: day }).catch((err) =>
        log.warn({ err: err?.message }, 'Could not provision the day being listed'),
      );
    }

    filter.serviceDate = { $gte: day, $lt: new Date(day.getTime() + 86_400_000) };
  }
  if (status) filter.status = status;
  if (busId) filter.busId = busId;
  if (tripType) filter.tripType = tripType;

  // Last, so a contractor's own `busId=` parameter narrows within their fleet
  // rather than reaching outside it. Trips have no repository to do this for
  // us; the policy still comes from `scopeService` (`PL-28`).
  if (ctx.scope) Object.assign(filter, ctx.scope.filterFor('Trip'));

  return Trip.find(filter)
    .populate('busId', 'fleetNumber registrationNumber publicId capacity')
    .populate('routeId', 'name code publicId')
    .populate('driverId', 'firstName lastName publicId')
    .populate('caretakerId', 'firstName lastName publicId')
    .sort({ serviceDate: -1, tripType: 1 })
    .limit(Math.min(limit, 200))
    .lean();
}

export async function getTrip(ctx, tripId, { withManifest = true } = {}) {
  const filter = mongoose.isValidObjectId(tripId)
    ? { _id: tripId, schoolId: ctx.schoolId }
    : { publicId: tripId, schoolId: ctx.schoolId };

  if (ctx.scope) Object.assign(filter, ctx.scope.filterFor('Trip'));

  /*
   * A contractor runs the vehicle; they are not entitled to the children on
   * it. They hold no student permission at all, and this read was the one way
   * round that — thirty named children per trip, handed to a haulage company.
   *
   * Not expressible as a permission check: the school administrator who *is*
   * entitled to the manifest reads it under `trip.view` too, and does not hold
   * `manifest.view` either. The contractor relationship is the distinction, so
   * it is the one tested.
   */
  const trip = await Trip.findOne(filter)
    .populate('busId', 'fleetNumber registrationNumber publicId capacity')
    .populate('routeId', 'name code publicId corridorMeters')
    .populate('driverId', 'firstName lastName publicId phone')
    .populate('caretakerId', 'firstName lastName publicId phone')
    .lean();

  if (!trip) throw notFound('Trip');

  /*
   * ...but the crew on the bus are not "the contractor".
   *
   * A caretaker's whole job is marking children on and off, and in this
   * product a crew member employed by a contractor carries that contractor's
   * id — so the isolation rule above, applied by relationship alone, emptied
   * the manifest for exactly the person holding the list. The rule is about
   * the firm, not about everyone who works for it, so it is narrowed here to
   * callers who are not the driver or caretaker of this trip.
   */
  const staffId = ctx.actor?.staffId ? String(ctx.actor.staffId) : null;
  const isCrewOnThisTrip =
    Boolean(staffId) &&
    (String(trip.driverId?._id ?? trip.driverId) === staffId ||
      String(trip.caretakerId?._id ?? trip.caretakerId) === staffId);

  const manifestAllowed = withManifest && (!ctx.scope?.contractorId || isCrewOnThisTrip);

  const [stops, manifest] = await Promise.all([
    RouteStop.find({ schoolId: ctx.schoolId, routeId: trip.routeId?._id ?? trip.routeId })
      .sort({ sequence: 1 })
      .lean(),
    manifestAllowed ? TripStudent.find({ tripId: trip._id }).sort({ studentName: 1 }).lean() : [],
  ]);

  /*
   * Whether this caller may *work* the manifest, as opposed to read it.
   *
   * Sent with the trip because the crew app cannot work it out: the answer
   * depends on the trip's frozen `crewMode` and on who the caller is, and a
   * permission alone no longer settles it now that a driver holds the manifest
   * permissions for one-person vehicles. Without this the driver of a two-crew
   * bus would be shown buttons the server then refuses, which on a moving bus
   * is worse than showing nothing.
   */
  return {
    ...trip,
    stops,
    manifest,
    counts: countManifest(manifest),
    canManageManifest: manifestAllowed && mayWorkManifest(ctx, trip),
  };
}

const countManifest = (manifest) => ({
  expected: manifest.length,
  boarded: manifest.filter((m) => m.status === MANIFEST_STATUS.ONBOARD).length,
  offboarded: manifest.filter((m) => m.status === MANIFEST_STATUS.OFFBOARD).length,
  absent: manifest.filter((m) => m.status === MANIFEST_STATUS.ABSENT).length,
  awaiting: manifest.filter((m) => m.status === MANIFEST_STATUS.EXPECTED).length,
});

/**
 * The trip a crew member should see right now.
 *
 * Today's trips for their assignment, active ones first. The crew app opens to
 * this and nothing else — a driver should not have to find their own trip in a
 * list while sitting in a bus.
 */
export async function crewTripsToday(ctx, { driverId, caretakerId } = {}) {
  /*
   * The crew opening the app is what puts the day on the board.
   *
   * This is the call that matters most. The driver is the first person awake
   * and the last one who can do anything about an empty day — by the time
   * they are on the kerb, there is nobody in the office to create a trip for
   * them. A failure here must still show whatever is already there, so it is
   * caught: a provisioning problem is not a reason to hide this morning's
   * manifest from the person driving it.
   */
  const { serviceDate: day } = await ensureDayTrips(ctx).catch((err) => {
    log.warn({ err: err?.message }, 'Could not provision today for the crew');
    return { serviceDate: toServiceDate() };
  });

  const filter = {
    schoolId: ctx.schoolId,
    serviceDate: { $gte: day, $lt: new Date(day.getTime() + 86_400_000) },
    status: { $nin: [TRIP_STATUS.CANCELLED] },
  };

  if (driverId || caretakerId) {
    filter.$or = [
      ...(driverId ? [{ driverId }] : []),
      ...(caretakerId ? [{ caretakerId }] : []),
    ];
  }

  const trips = await Trip.find(filter)
    .populate('busId', 'fleetNumber registrationNumber publicId capacity')
    .populate('routeId', 'name code publicId')
    .sort({ tripType: 1 })
    .lean();

  // Running trips first, then not-yet-started, then finished.
  const rank = (t) =>
    t.status === TRIP_STATUS.COMPLETED ? 2 : t.status === TRIP_STATUS.SCHEDULED ? 1 : 0;

  return trips.sort((a, b) => rank(a) - rank(b));
}

/* -------------------------------------------------------------------------- */
/* Provisioning a day                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Put an operating day's trips on the board, without anybody asking.
 *
 * Until this existed, a trip had to be created before it could be started, so
 * every school morning depended on somebody in the office remembering. Forget
 * once and the crews open the app to an empty day — no manifest, no
 * attendance, no tracking for the parents — and the failure lands at half
 * past six, when there is nobody to fix it.
 *
 * It is **lazy, not scheduled**. A nightly job would be the obvious design
 * and is the wrong one here: a queued job needs a worker process, and a
 * deployment without one fails exactly the way the office forgetting did,
 * only more quietly. Reading the day is the trigger instead, so the first
 * person to look — a driver opening the crew app, the office opening Trips —
 * is what brings the day into being. Nothing to run, nothing to remember,
 * nothing to miss.
 *
 * Safe to call on every read. It is idempotent three times over: the early
 * return below, the duplicate check inside `createTrip`, and the unique index
 * on `(schoolId, busId, serviceDate, tripType)` which decides the race when
 * two drivers open the app in the same second.
 *
 * It provisions **only from the fleet's own defaults** — a bus in service
 * with a default route — and it never guesses. A bus with no default route
 * produces nothing, because a trip carries a manifest of real children and
 * inventing a route for them is worse than showing nothing at all.
 *
 * Returns the day it worked on, because that day is the school's own and a
 * caller filtering on `toServiceDate()` would be a timezone out before dawn.
 *
 * @returns {Promise<{created: number, skipped: string|null, serviceDate: Date}>}
 */
export async function ensureDayTrips(ctx, { serviceDate, req } = {}) {
  const school = await School.findById(ctx.schoolId)
    .select('timezone settings.autoCreateTrips settings.operatingDays')
    .lean();

  if (!school) {
    return { created: 0, skipped: 'no-school', serviceDate: toServiceDate(serviceDate) };
  }

  const day = serviceDate
    ? toServiceDate(serviceDate)
    : localCalendarDate(new Date(), school.timezone);

  if (school.settings?.autoCreateTrips === false) {
    return { created: 0, skipped: 'disabled', serviceDate: day };
  }

  const operating = school.settings?.operatingDays ?? [1, 2, 3, 4, 5];
  if (!operating.includes(day.getUTCDay())) {
    return { created: 0, skipped: 'not-an-operating-day', serviceDate: day };
  }

  const { holiday } = await isTransportHoliday(ctx.schoolId, day);
  if (holiday) return { created: 0, skipped: 'holiday', serviceDate: day };

  /*
   * The cheap way out, and the one taken all day long.
   *
   * After the first read of a morning the trips exist, and this is a single
   * indexed count rather than a fleet-wide scan. It deliberately does not
   * check that *every* bus has one: a bus added at lunchtime does not
   * retroactively acquire a morning run, and the office creating that by
   * hand is the honest outcome.
   */
  const already = await Trip.countDocuments({ schoolId: ctx.schoolId, serviceDate: day });

  if (already > 0) {
    const repaired = await adoptCrewFromFleet(ctx, day);
    return { created: 0, repaired, skipped: 'already-provisioned', serviceDate: day };
  }

  const buses = await Bus.find({
    schoolId: ctx.schoolId,
    status: { $in: [BUS_STATUS.AVAILABLE, BUS_STATUS.ASSIGNED] },
    defaultRouteId: { $ne: null },
  })
    .select('_id fleetNumber defaultRouteId defaultDriverId defaultCaretakerId crewMode')
    .lean();

  let created = 0;
  const notReady = [];

  for (const bus of buses) {
    const driverOnly = (bus.crewMode ?? CREW_MODE.DRIVER_AND_CARETAKER) === CREW_MODE.DRIVER_ONLY;

    /*
     * A bus whose crew is not set yet produces nothing.
     *
     * It used to produce a trip with `driverId: null`, which is worse than
     * producing nothing: the office saw a scheduled run on the board and the
     * crew saw an empty day, and the two views never disagreed out loud. A
     * missing row is at least visibly missing, and `fleetReadiness` names the
     * bus and the person who has to be added.
     */
    if (!bus.defaultDriverId || (!driverOnly && !bus.defaultCaretakerId)) {
      notReady.push(bus.fleetNumber);
      continue;
    }

    for (const tripType of [TRIP_TYPE.MORNING, TRIP_TYPE.AFTERNOON]) {
      try {
        await createTrip(
          ctx,
          {
            busId: bus._id,
            routeId: bus.defaultRouteId,
            tripType,
            serviceDate: day,
            driverId: bus.defaultDriverId ?? undefined,
            caretakerId: driverOnly ? undefined : (bus.defaultCaretakerId ?? undefined),
          },
          { req },
        );
        created += 1;
      } catch (err) {
        /*
         * One bus must not cost the other eight their morning.
         *
         * A duplicate key or a CONFLICT is the race resolving itself and is
         * not worth a line. Anything else is a bus that genuinely cannot run
         * today — retired mid-provision, a route deleted — and the office
         * sees that as a missing row, which is the truth.
         */
        if (err?.code === ERROR_CODES.CONFLICT || err?.code === 11000) continue;
        log.warn(
          { busId: String(bus._id), tripType, err: err?.message },
          'Could not provision a trip',
        );
      }
    }
  }

  if (created > 0) {
    log.info({ schoolId: String(ctx.schoolId), serviceDate: day, created }, 'Provisioned a day');
  }

  if (notReady.length > 0) {
    log.info(
      { schoolId: String(ctx.schoolId), serviceDate: day, notReady },
      'Buses skipped for the day: crew not set',
    );
  }

  return { created, repaired: 0, notReady, skipped: null, serviceDate: day };
}

/**
 * Give a crewless trip the bus's crew.
 *
 * The order a school sets itself up in is not the order the code wanted. A
 * bus is created, the day provisions itself from it, and the driver is hired
 * and attached an hour later — by which time the trips exist and carry
 * nobody. Until this ran, that was unrecoverable from the UI: there is one
 * trip per bus per day per direction by unique index, so the office could
 * neither re-crew the trip nor replace it.
 *
 * So a scheduled trip with no crew adopts whatever the bus says now. Only
 * `SCHEDULED`, and only where the field is empty — a trip that has started,
 * or one somebody crewed deliberately, is never rewritten. Idempotent, and
 * cheap enough to sit on the read that already provisions the day.
 */
async function adoptCrewFromFleet(ctx, day) {
  const orphans = await Trip.find({
    schoolId: ctx.schoolId,
    serviceDate: day,
    status: TRIP_STATUS.SCHEDULED,
    $or: [{ driverId: null }, { caretakerId: null, crewMode: CREW_MODE.DRIVER_AND_CARETAKER }],
  })
    .select('busId driverId caretakerId crewMode publicId')
    .lean();

  if (orphans.length === 0) return 0;

  const buses = await Bus.find({
    schoolId: ctx.schoolId,
    _id: { $in: orphans.map((t) => t.busId) },
  })
    .select('fleetNumber crewMode defaultDriverId defaultCaretakerId')
    .lean();

  const busById = new Map(buses.map((b) => [String(b._id), b]));
  let repaired = 0;

  for (const trip of orphans) {
    const bus = busById.get(String(trip.busId));
    if (!bus) continue;

    const driverOnly = (trip.crewMode ?? bus.crewMode) === CREW_MODE.DRIVER_ONLY;
    const patch = {};

    if (!trip.driverId && bus.defaultDriverId) patch.driverId = bus.defaultDriverId;
    if (!driverOnly && !trip.caretakerId && bus.defaultCaretakerId) {
      patch.caretakerId = bus.defaultCaretakerId;
    }

    if (Object.keys(patch).length === 0) continue;

    await Trip.updateOne(
      { _id: trip._id, status: TRIP_STATUS.SCHEDULED },
      {
        $set: patch,
        $push: {
          timeline: {
            type: 'TRIP_CREW_ASSIGNED',
            message: `Crew taken from ${bus.fleetNumber}`,
            at: new Date(),
          },
        },
      },
    );

    repaired += 1;
  }

  if (repaired > 0) {
    log.info(
      { schoolId: String(ctx.schoolId), serviceDate: day, repaired },
      'Crewless trips adopted the fleet’s crew',
    );
  }

  return repaired;
}

/**
 * The day, as the office needs to see it before it starts.
 *
 * One call behind one screen: which buses can run, what each one is missing,
 * which trips already exist, and which of those nobody is crewed on. The
 * repair runs first, so the screen never reports a problem that this read has
 * already fixed.
 */
export async function dayReadiness(ctx, { serviceDate } = {}) {
  const school = await School.findById(ctx.schoolId)
    .select('timezone settings.autoCreateTrips settings.operatingDays')
    .lean();

  const day = serviceDate
    ? toServiceDate(serviceDate)
    : localCalendarDate(new Date(), school?.timezone);

  const repaired = await adoptCrewFromFleet(ctx, day);
  const [readiness, { holiday, name }] = await Promise.all([
    fleetReadiness(ctx, day),
    isTransportHoliday(ctx.schoolId, day),
  ]);

  const operatingDays = school?.settings?.operatingDays ?? [1, 2, 3, 4, 5];

  return {
    ...readiness,
    repaired,
    holiday: holiday ? name : null,
    // A Saturday at a five-day school produces no trips, and that is a
    // setting rather than a fault — said plainly, because an empty board with
    // no explanation reads as a broken product.
    operatingDay: operatingDays.includes(day.getUTCDay()),
    autoCreate: school?.settings?.autoCreateTrips !== false,
  };
}

/* -------------------------------------------------------------------------- */
/* Creating a trip                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Create a trip and freeze its manifest.
 *
 * The manifest is built from the assignments in force on the service date and
 * then stored. Reading it live would mean a reassignment made at lunchtime
 * silently rewrote this morning's expected list.
 */
export async function createTrip(ctx, params, { req, allowOnHoliday = false } = {}) {
  const { busId, routeId, tripType, serviceDate = new Date(), driverId, caretakerId } = params;

  if (!Object.values(TRIP_TYPE).includes(tripType)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Unknown trip type.');
  }

  const day = toServiceDate(serviceDate);

  /*
   * Not on a declared holiday (`SC-27`).
   *
   * Before the calendar existed this had no way of knowing, so a holiday
   * still produced a full morning of trips, a manifest per bus, and a
   * reconciliation alert for every child who did not board a bus that never
   * ran. `allowOnHoliday` is the deliberate override for the day a school
   * runs an exam shuttle on a closed day — refusing outright would make the
   * calendar a trap rather than a help.
   */
  if (!allowOnHoliday) {
    const { holiday, name } = await isTransportHoliday(ctx.schoolId, day);
    if (holiday) {
      throw conflict(
        `${name} is a declared holiday and the buses are not running. Create it anyway if this is an exception.`,
        ERROR_CODES.CONFLICT,
        { holiday: name, serviceDate: day },
      );
    }
  }

  /*
   * Claimed before the transaction opens, deliberately. The sequence comes from
   * an atomic counter, and a duplicate key *inside* a transaction aborts it and
   * poisons the session — retrying there is not possible.
   */
  const publicId = await Trip.nextPublicId(ctx.schoolId, day);

  return inTransaction(async (session) => {
    const [bus, route, school] = await Promise.all([
      Bus.findOne({ _id: busId, schoolId: ctx.schoolId })
        .select('fleetNumber status capacity crewMode defaultDriverId defaultCaretakerId')
        .session(session)
        .lean(),
      Route.findOne({ _id: routeId, schoolId: ctx.schoolId })
        .select('name morningStartTime afternoonStartTime')
        .session(session)
        .lean(),
      // Only for the timezone: "07:30" is a time in the school's own place.
      School.findById(ctx.schoolId).select('timezone').session(session).lean(),
    ]);

    if (!bus) throw notFound('Bus');
    if (!route) throw notFound('Route');

    if (bus.status === BUS_STATUS.RETIRED || bus.status === BUS_STATUS.BREAKDOWN) {
      throw conflict(`${bus.fleetNumber} is not available for service (${bus.status}).`);
    }

    const crewMode = bus.crewMode ?? CREW_MODE.DRIVER_AND_CARETAKER;
    const driverOnly = crewMode === CREW_MODE.DRIVER_ONLY;

    /*
     * Refused rather than quietly dropped. Naming a caretaker on a one-person
     * van is a disagreement between two people's understanding of the fleet —
     * the office that built the rota and the office that set the vehicle up —
     * and silently ignoring one of them would leave a caretaker believing they
     * were rostered onto a bus that will never show them a manifest.
     */
    if (driverOnly && caretakerId) {
      throw conflict(
        `${bus.fleetNumber} runs with a driver only. Change the bus's crew mode before assigning a caretaker.`,
      );
    }

    /*
     * A one-person van with no driver has nobody at all who can record
     * attendance, which is the failure this whole mode exists to end. Caught
     * here, where it is still a form the office can correct, rather than at
     * half past six in the morning on a kerb.
     */
    const tripDriverId = driverId ?? bus.defaultDriverId ?? null;
    const tripCaretakerId = driverOnly ? null : (caretakerId ?? bus.defaultCaretakerId ?? null);

    /*
     * A trip is crewed, or it is not created.
     *
     * This used to be enforced only for a one-person van, and the gap was the
     * product's worst failure. `crewTripsToday` finds a crew member's work by
     * matching `driverId` or `caretakerId` against their staff record, so a
     * trip with neither belongs to nobody: it exists on the office's board,
     * it never appears on any phone, and the driver standing at the bus has
     * no vehicle check and no start button. There is no screen that explains
     * that, because from every screen's point of view nothing is wrong.
     *
     * The office is told here instead, while it is still a form they can
     * correct, and told which person is missing rather than that "the trip is
     * invalid".
     */
    if (!tripDriverId) {
      throw conflict(
        driverOnly
          ? `${bus.fleetNumber} runs with a driver only, so the trip needs a driver — nobody else can record attendance on it.`
          : `${bus.fleetNumber} needs a driver before a trip can be created. Set one on the bus, or choose one here.`,
        ERROR_CODES.CONFLICT,
        { missing: 'DRIVER', busId: String(bus._id), fleetNumber: bus.fleetNumber },
      );
    }

    if (!driverOnly && !tripCaretakerId) {
      throw conflict(
        `${bus.fleetNumber} carries a caretaker, so the trip needs one — the driver may not work the manifest on this vehicle.`,
        ERROR_CODES.CONFLICT,
        { missing: 'CARETAKER', busId: String(bus._id), fleetNumber: bus.fleetNumber },
      );
    }

    const existing = await Trip.findOne({
      schoolId: ctx.schoolId,
      busId,
      serviceDate: day,
      tripType,
    })
      .session(session)
      .lean();

    if (existing) {
      throw conflict(
        `${bus.fleetNumber} already has a ${tripType.toLowerCase()} trip on this date.`,
        ERROR_CODES.CONFLICT,
        { tripId: existing.publicId },
      );
    }

    const [trip] = await Trip.create(
      [
        {
          schoolId: ctx.schoolId,
          publicId,
          busId,
          routeId,
          driverId: tripDriverId,
          caretakerId: tripCaretakerId,
          /*
           * Frozen with the capacity and the timetable below, and for a
           * stronger reason than either: this is the record of who was
           * permitted to mark a child aboard. See `models/Trip.js`.
           */
          crewMode,
          tripType,
          serviceDate: day,
          /*
           * The two measurements this trip will later be judged against,
           * frozen now.
           *
           * Both are read from records that an administrator may edit at any
           * time — the bus's seating and the route's timetable — and both are
           * the denominator of a report about *this* morning. Left as
           * references, a seat count corrected in June would restate January's
           * utilisation and a timetable moved by a quarter of an hour would
           * invent a quarter of an hour of delay on every past run. See the
           * field comments on `models/Trip.js`.
           */
          busCapacity: bus.capacity ?? null,
          scheduledDepartureAt: scheduledDeparture(route, tripType, day, school?.timezone),
          status: TRIP_STATUS.SCHEDULED,
          timeline: [
            { type: 'TRIP_CREATED', message: `Trip created for ${bus.fleetNumber}`, actorId: req?.user?.id },
          ],
        },
      ],
      session ? { session, ordered: true } : {},
    );

    const manifest = await buildManifest(ctx, trip, { tripType, serviceDate: day, session });

    await recordAudit({
      action: AUDIT_ACTION.TRIP_CREATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Trip', id: trip._id, publicId: trip.publicId, label: `${bus.fleetNumber} ${tripType}` },
      /*
       * `onHoliday` only when the override was taken. A trip run on a day the
       * school declared shut is the one creation worth being able to find
       * again, and an absent key reads better than a false one on every
       * ordinary trip.
       */
      context: {
        route: route.name,
        expectedStudents: manifest.length,
        ...(allowOnHoliday ? { onHoliday: true } : {}),
      },
      session,
    });

    return { trip: trip.toObject(), manifestSize: manifest.length };
  });
}

/**
 * The planned departure for this trip, as an instant.
 *
 * A route publishes two times, one per direction, as "HH:mm" in the school's
 * timezone. Which of them applies is decided by the trip type and nothing
 * else; a route with no time for this direction returns null, and the trip
 * simply has no schedule to be measured against.
 */
function scheduledDeparture(route, tripType, serviceDate, timezone) {
  const hhmm = tripType === TRIP_TYPE.MORNING ? route?.morningStartTime : route?.afternoonStartTime;
  return wallClockToUtc(serviceDate, hhmm, timezone ?? undefined);
}

/** Snapshot the children expected on this trip. */
async function buildManifest(ctx, trip, { tripType, serviceDate, session }) {
  const assignments = await studentsOnBus(ctx, trip.busId, { onDay: serviceDate, tripType });

  if (assignments.length === 0) return [];

  const rows = assignments.map((a) => ({
    schoolId: ctx.schoolId,
    tripId: trip._id,
    /*
     * The day, carried on the row rather than left on the trip.
     *
     * An attendance report asks "how many children travelled each day", and
     * this is the field that lets it answer without collecting a month of trip
     * ids first. It is written here because here is where a manifest row is
     * born — there is no other producer, so there is no second place for it to
     * be forgotten.
     */
    serviceDate,
    studentId: a.studentId?._id ?? a.studentId,
    assignmentId: a._id,
    pickupStopId: a.pickupStopId?._id ?? a.pickupStopId,
    dropStopId: a.dropStopId?._id ?? a.dropStopId,
    studentName: `${a.studentId?.firstName ?? ''} ${a.studentId?.lastName ?? ''}`.trim(),
    admissionNumber: a.studentId?.admissionNumber,
    transportInstructions: a.studentId?.transportInstructions,
    status: MANIFEST_STATUS.EXPECTED,
  }));

  return TripStudent.create(rows, session ? { session, ordered: true } : {});
}

/* -------------------------------------------------------------------------- */
/* Checklist and start                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Submit the pre-trip vehicle inspection.
 *
 * Every item must be answered, and a failed item needs a note. A checklist that
 * can be submitted blank is a checklist nobody reads.
 */
export async function submitChecklist(ctx, tripId, items, { req } = {}) {
  const trip = await findTripDoc(ctx, tripId);

  if (trip.status !== TRIP_STATUS.SCHEDULED && trip.status !== TRIP_STATUS.TRIP_READY) {
    throw conflict('The checklist can only be completed before the trip starts.');
  }

  const answered = new Set(items.map((i) => i.item));
  const missing = CHECKLIST_ITEMS.filter((item) => !answered.has(item));

  if (missing.length) {
    throw new AppError(ERROR_CODES.CHECKLIST_INCOMPLETE, 'Every checklist item must be answered.', {
      details: { missing },
    });
  }

  const failedWithoutNote = items.filter((i) => !i.ok && !i.note?.trim());
  if (failedWithoutNote.length) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'Add a note explaining each item that failed.',
      { details: { items: failedWithoutNote.map((i) => i.item) } },
    );
  }

  trip.checklist = items;
  trip.checklistCompletedAt = new Date();
  trip.checklistCompletedBy = req?.user?.id;

  const failed = items.filter((i) => !i.ok);

  /*
   * A failed item does not block the trip on its own — a missing first aid kit
   * is for the school to judge, not for software to decide. It is recorded
   * prominently and the trip stays in SCHEDULED rather than becoming ready.
   */
  if (failed.length === 0 && canTransition(trip.status, TRIP_STATUS.TRIP_READY)) {
    trip.status = TRIP_STATUS.TRIP_READY;
  }

  trip.addTimeline({
    type: 'CHECKLIST_COMPLETED',
    message: failed.length
      ? `Checklist completed with ${failed.length} issue(s): ${failed.map((f) => f.item).join(', ')}`
      : 'Vehicle checklist passed',
    actorId: req?.user?.id,
    actorName: req?.user?.fullName,
    detail: { failed: failed.map((f) => ({ item: f.item, note: f.note })) },
  });

  await trip.save();

  return { trip: trip.toObject(), failedItems: failed };
}

/**
 * Start a trip.
 *
 * Gated on the checklist when the school requires one, and on the transition
 * table — which is what stops a completed trip being restarted.
 */
export async function startTrip(ctx, tripId, { location, req } = {}) {
  const trip = await findTripDoc(ctx, tripId);

  if (trip.status === TRIP_STATUS.IN_TRANSIT) {
    throw new AppError(ERROR_CODES.TRIP_ALREADY_STARTED, 'This trip has already started.');
  }

  /*
   * The checklist gate is checked first. An incomplete checklist is *why* a
   * SCHEDULED trip cannot move straight to IN_TRANSIT, and "complete the
   * checklist" is something a crew member can act on, where "SCHEDULED cannot
   * become IN_TRANSIT" is not.
   */
  /*
   * Crew first, because an uncrewed trip is not a trip anybody can run: there
   * is no driver to hold responsible for the vehicle check and, on a bus that
   * carries one, nobody permitted to mark a child aboard. `createTrip` refuses
   * to make one — this catches the rows that predate that rule.
   */
  const driverOnlyTrip = trip.crewMode === CREW_MODE.DRIVER_ONLY;

  if (!trip.driverId || (!driverOnlyTrip && !trip.caretakerId)) {
    throw conflict(
      'This trip has no crew assigned. The school office must assign a driver'
        + (driverOnlyTrip ? '' : ' and a caretaker')
        + ' before it can start.',
      ERROR_CODES.CONFLICT,
      { missing: !trip.driverId ? 'DRIVER' : 'CARETAKER' },
    );
  }

  const school = await School.findById(ctx.schoolId).select('settings').lean();

  if (school?.settings?.requireVehicleChecklist && !trip.checklistCompletedAt) {
    throw new AppError(
      ERROR_CODES.CHECKLIST_INCOMPLETE,
      'Complete the vehicle checklist before starting the trip.',
    );
  }

  if (!canTransition(trip.status, TRIP_STATUS.IN_TRANSIT)) {
    throw invalidTripTransition(trip.status, TRIP_STATUS.IN_TRANSIT);
  }

  trip.status = TRIP_STATUS.IN_TRANSIT;
  trip.startedAt = new Date();
  trip.startedBy = req?.user?.id;
  if (location) trip.startLocation = toPoint(location.lat, location.lng);

  /*
   * Punctuality is decided here, once, and never recomputed.
   *
   * `delayMinutes` has been declared on the schema since M1 and nothing has
   * ever written to it, so every punctuality figure this product could have
   * shown would have been a column of zeros. The number is the difference
   * between when the bus actually pulled out and when the timetable said it
   * would — both of which are known at exactly this moment and at no later
   * one, which is why it is computed on the transition rather than derived on
   * read. A derived figure would quietly change whenever somebody edited the
   * route, which is the bug the frozen `scheduledDepartureAt` exists to stop.
   *
   * It stays null when the route published no time for this direction. A trip
   * with no timetable is not a punctual trip; it is an unmeasured one, and the
   * reports exclude it rather than counting it as a success.
   */
  if (trip.scheduledDepartureAt) {
    trip.delayMinutes = Math.round(
      (trip.startedAt.getTime() - trip.scheduledDepartureAt.getTime()) / 60_000,
    );
  }

  trip.addTimeline({
    type: 'TRIP_STARTED',
    message: 'Trip started',
    actorId: req?.user?.id,
    actorName: req?.user?.fullName,
    location: trip.startLocation,
    // Kept on the entry too: the timeline is what an operations team reads
    // after the fact, and "started" without "eleven minutes late" is half the
    // sentence.
    detail: trip.delayMinutes === null ? undefined : { delayMinutes: trip.delayMinutes },
  });

  await trip.save();
  await Bus.updateOne({ _id: trip.busId }, { $set: { status: BUS_STATUS.IN_TRANSIT } });

  await recordAudit({
    action: AUDIT_ACTION.TRIP_STARTED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Trip', id: trip._id, publicId: trip.publicId },
  });

  return trip.toObject();
}

/**
 * Put a crew on a trip, or change the one it has.
 *
 * The missing half of the day's setup. A trip's crew was decided once, when
 * it was created, and could never be corrected: a driver off sick, a bus
 * re-crewed at the last minute, or — the case that made this urgent — a trip
 * provisioned before anybody had been hired. The unique index on
 * `(schoolId, busId, serviceDate, tripType)` means the office cannot work
 * around it by creating a second trip either.
 *
 * Only before the wheels turn. Once a trip is running, the crew on it is the
 * crew who took the children, and that is a record rather than a plan: a
 * boarding already recorded names the person who recorded it, and rewriting
 * the roster underneath it would make the two disagree.
 */
export async function assignCrew(ctx, tripId, { driverId, caretakerId } = {}, { req } = {}) {
  const trip = await findTripDoc(ctx, tripId);

  if (trip.status !== TRIP_STATUS.SCHEDULED) {
    throw conflict(
      `This trip is ${trip.status.toLowerCase().replace('_', ' ')}. Crew can only be changed before it starts.`,
    );
  }

  const driverOnly = trip.crewMode === CREW_MODE.DRIVER_ONLY;

  if (driverOnly && caretakerId) {
    throw conflict(
      'This trip runs with a driver only. Change the bus’s crew mode before assigning a caretaker.',
    );
  }

  const nextDriverId = driverId ?? trip.driverId ?? null;
  const nextCaretakerId = driverOnly ? null : (caretakerId ?? trip.caretakerId ?? null);

  if (!nextDriverId) throw conflict('A trip needs a driver.');
  if (!driverOnly && !nextCaretakerId) {
    throw conflict('This bus carries a caretaker, so the trip needs one.');
  }

  /*
   * Both must exist in this school. The ids arrive from a form, and a trip
   * pointing at another tenant's driver would be a tenant leak the crew app
   * would then act on.
   */
  const [driver, caretaker] = await Promise.all([
    Driver.findOne({ _id: nextDriverId, schoolId: ctx.schoolId }).select('firstName lastName status').lean(),
    nextCaretakerId
      ? Caretaker.findOne({ _id: nextCaretakerId, schoolId: ctx.schoolId }).select('firstName lastName status').lean()
      : null,
  ]);

  if (!driver) throw notFound('Driver');
  if (nextCaretakerId && !caretaker) throw notFound('Caretaker');

  const named = (p) => `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim();
  const crewLabel = [driver && named(driver), caretaker && named(caretaker)].filter(Boolean).join(' and ');

  trip.driverId = nextDriverId;
  trip.caretakerId = nextCaretakerId;

  trip.addTimeline({
    type: 'TRIP_CREW_ASSIGNED',
    message: `Crew set to ${crewLabel}`,
    actorId: req?.user?.id,
    actorName: req?.user?.fullName,
  });

  await trip.save();

  await recordAudit({
    action: AUDIT_ACTION.TRIP_CREW_ASSIGNED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Trip', id: trip._id, publicId: trip.publicId },
    context: { crew: crewLabel },
  });

  return trip.toObject();
}

/* -------------------------------------------------------------------------- */
/* Completion and reconciliation                                              */
/* -------------------------------------------------------------------------- */

/**
 * Reconcile a trip: expected vs boarded vs offboarded vs absent.
 *
 * Read-only, so the crew app can show the state before anyone tries to end the
 * trip — finding out at the depot that a child is unaccounted for is much worse
 * than finding out two stops earlier.
 */
export async function reconcile(ctx, tripId) {
  const trip = await findTripDoc(ctx, tripId);
  const manifest = await TripStudent.find({ tripId: trip._id }).lean();

  const counts = countManifest(manifest);
  const unaccounted = manifest.filter((m) => m.status === MANIFEST_STATUS.ONBOARD);

  return {
    ...counts,
    // Still aboard at the end of the run. Must be empty to complete cleanly.
    unaccounted: unaccounted.map((m) => ({
      studentId: m.studentId,
      name: m.studentName,
      admissionNumber: m.admissionNumber,
      boardedAt: m.boardedAt,
      dropStopId: m.dropStopId,
    })),
    canComplete: unaccounted.length === 0,
  };
}

/**
 * Complete a trip (docs/WORKFLOWS.md §6).
 *
 * Blocks while any child is still ONBOARD. An authorized user may override, and
 * the override is recorded permanently with a reason — the point is not to make
 * it impossible, but to make it impossible to do *accidentally* or *silently*.
 */
export function completeTrip(ctx, tripId, { location, override, overrideReason, req } = {}) {
  return inTransaction(async (session) => {
    const trip = await findTripDoc(ctx, tripId, session);

    if (!canTransition(trip.status, TRIP_STATUS.COMPLETED)) {
      throw invalidTripTransition(trip.status, TRIP_STATUS.COMPLETED);
    }

    const manifest = await TripStudent.find({ tripId: trip._id }).session(session).lean();
    const counts = countManifest(manifest);
    const stillOnboard = manifest.filter((m) => m.status === MANIFEST_STATUS.ONBOARD);

    if (stillOnboard.length > 0 && !override) {
      throw reconciliationIncomplete({
        stillOnboard: stillOnboard.map((m) => ({
          studentId: String(m.studentId),
          name: m.studentName,
          admissionNumber: m.admissionNumber,
        })),
        ...counts,
      });
    }

    if (stillOnboard.length > 0 && !overrideReason?.trim()) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        'An override needs a reason. It is kept with the trip record permanently.',
      );
    }

    trip.status = TRIP_STATUS.COMPLETED;
    trip.endedAt = new Date();
    trip.endedBy = req?.user?.id;
    if (location) trip.endLocation = toPoint(location.lat, location.lng);

    trip.reconciliation = {
      ...counts,
      unaccountedStudentIds: stillOnboard.map((m) => m.studentId),
      completedCleanly: stillOnboard.length === 0,
      overriddenBy: stillOnboard.length ? req?.user?.id : null,
      overriddenAt: stillOnboard.length ? new Date() : null,
      overrideReason: stillOnboard.length ? overrideReason : null,
    };

    trip.addTimeline({
      type: stillOnboard.length ? 'TRIP_COMPLETED_WITH_OVERRIDE' : 'TRIP_COMPLETED',
      message: stillOnboard.length
        ? `Trip completed with ${stillOnboard.length} student(s) unaccounted for: ${overrideReason}`
        : 'Trip completed, all students accounted for',
      actorId: req?.user?.id,
      actorName: req?.user?.fullName,
      location: trip.endLocation,
      detail: counts,
    });

    await trip.save({ session });
    await Bus.updateOne({ _id: trip.busId }, { $set: { status: BUS_STATUS.AVAILABLE } }, { session });

    await recordAudit({
      action: stillOnboard.length
        ? AUDIT_ACTION.TRIP_RECONCILIATION_OVERRIDDEN
        : AUDIT_ACTION.TRIP_COMPLETED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Trip', id: trip._id, publicId: trip.publicId },
      context: {
        ...counts,
        unaccounted: stillOnboard.map((m) => m.studentName),
        overrideReason: overrideReason ?? null,
      },
      session,
    });

    return { trip: trip.toObject(), reconciliation: trip.reconciliation };
  });
}

/**
 * Move a trip to an exception state — delayed, deviating, broken down — or back.
 * Every change is checked against the transition table.
 */
export async function changeStatus(ctx, tripId, nextStatus, { reason, req } = {}) {
  const trip = await findTripDoc(ctx, tripId);

  if (!canTransition(trip.status, nextStatus)) {
    throw invalidTripTransition(trip.status, nextStatus);
  }

  const previous = trip.status;
  trip.status = nextStatus;

  if (nextStatus === TRIP_STATUS.CANCELLED) {
    trip.cancelledReason = reason;
  }

  trip.addTimeline({
    type: `STATUS_${nextStatus}`,
    message: reason ? `${previous} → ${nextStatus}: ${reason}` : `${previous} → ${nextStatus}`,
    actorId: req?.user?.id,
    actorName: req?.user?.fullName,
  });

  await trip.save();
  return trip.toObject();
}

/* -------------------------------------------------------------------------- */

/** Load a trip as a document, scoped to the tenant. Accepts id or publicId. */
export async function findTripDoc(ctx, tripId, session) {
  const filter = mongoose.isValidObjectId(tripId)
    ? { _id: tripId, schoolId: ctx.schoolId }
    : { publicId: String(tripId).toUpperCase(), schoolId: ctx.schoolId };

  const trip = await Trip.findOne(filter).session(session ?? null);
  if (!trip) throw notFound('Trip');
  return trip;
}

export default {
  listTrips,
  getTrip,
  crewTripsToday,
  ensureDayTrips,
  dayReadiness,
  createTrip,
  assignCrew,
  submitChecklist,
  startTrip,
  reconcile,
  completeTrip,
  changeStatus,
  toServiceDate,
};
