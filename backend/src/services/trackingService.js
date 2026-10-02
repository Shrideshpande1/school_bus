/**
 * GPS ingest.
 *
 * One fix arrives from a crew device and fans out: Redis gets the current
 * position, a sampler may persist a history point, geofences and deviation
 * detection run, and the result is broadcast to the rooms allowed to see it.
 *
 * Authorisation happens here, before anything else, and it is narrower than the
 * usual permission check: holding `tracking.publish` is not enough. The device
 * must be registered, not revoked, and the user must be crew on *that* trip.
 * Otherwise a signed-in driver could move another school's bus across the map.
 *
 * Nothing in this path is allowed to fail the request except authorisation.
 * A bus reporting its position must not get a 500 because a geofence lookup was
 * slow — the position is the valuable part, and the rest is derived.
 */
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Bus } from '../models/Bus.js';
import * as locationService from './locationService.js';
import * as geofenceService from './geofenceService.js';
import * as deviceService from './deviceService.js';
import { AppError, notFound, tripNotActive, deviceRevoked, noActiveAssignment } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { isTripActive, GPS_HEALTH, TRIP_ACTIVE_STATUSES } from '../constants/domain.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'tracking' });

/**
 * Accept a position report.
 *
 * @param {object} ctx     tenant context
 * @param {object} fix     { tripId, lat, lng, speed, heading, accuracy, deviceId, occurredAt }
 * @param {object} options
 * @param {object} options.req
 * @param {{broadcast: Function}} [options.realtime] socket emitter; absent in tests
 */
export async function ingest(ctx, fix, { req, realtime } = {}) {
  const { trip, bus } = await authorizeFix(ctx, fix, req);

  const enriched = {
    ...fix,
    busId: trip.busId,
    tripId: trip._id,
  };

  // The one write that must happen. Everything below is derived from it.
  const stored = await locationService.setLiveLocation(trip.busId, enriched);

  const health = locationService.healthOf(0, fix.accuracy ?? null);

  const live = {
    busId: String(trip.busId),
    tripId: String(trip._id),
    fleetNumber: bus.fleetNumber,
    lat: fix.lat,
    lng: fix.lng,
    speed: fix.speed ?? null,
    heading: fix.heading ?? null,
    accuracy: fix.accuracy ?? null,
    health,
    receivedAt: stored.receivedAt,
  };

  realtime?.broadcast?.('bus:location', live, {
    schoolId: ctx.schoolId,
    busId: String(trip.busId),
    tripId: String(trip._id),
  });

  /*
   * Derived work is deliberately not awaited by the caller's critical path, and
   * each piece swallows its own errors. A device reporting every five seconds
   * should never be slowed by, or fail because of, a geofence query.
   */
  void deriveFromFix(ctx, { trip, bus, fix, realtime }).catch((err) => {
    log.error({ err: err.message, tripId: String(trip._id) }, 'Post-ingest processing failed');
  });

  return { accepted: true, live };
}

/**
 * History sampling, geofences and deviation detection.
 *
 * Runs after the position is already stored and broadcast.
 */
async function deriveFromFix(ctx, { trip, bus, fix, realtime }) {
  const routeId = trip.routeId;

  await Promise.allSettled([
    locationService.maybeRecordHistory(ctx, {
      busId: trip.busId,
      tripId: trip._id,
      deviceId: fix.deviceId,
      ...fix,
    }),

    deviceService.touchDevice(fix.deviceObjectId, { withLocation: true }),

    handleGeofences(ctx, { trip, bus, routeId, fix, realtime }),

    handleDeviation(ctx, { trip, bus, routeId, fix, realtime }),
  ]);
}

async function handleGeofences(ctx, { trip, bus, routeId, fix, realtime }) {
  const events = await geofenceService.evaluateStopGeofences(ctx, {
    tripId: trip._id,
    routeId,
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy,
  });

  for (const event of events) {
    // Assistive only: a geofence never records attendance (docs/REALTIME.md).
    realtime?.broadcast?.(
      'bus:stop-event',
      {
        type: event.type,
        tripId: String(trip._id),
        busId: String(trip.busId),
        fleetNumber: bus.fleetNumber,
        stop: { id: String(event.stop._id), name: event.stop.name, sequence: event.stop.sequence },
        distance: event.distance,
        at: new Date().toISOString(),
      },
      { schoolId: ctx.schoolId, busId: String(trip.busId), tripId: String(trip._id) },
    );

    await Trip.updateOne(
      { _id: trip._id },
      {
        $push: {
          timeline: {
            at: new Date(),
            type: event.type,
            message: `${event.type.replace(/_/g, ' ').toLowerCase()}: ${event.stop.name}`,
            stopId: event.stop._id,
          },
        },
      },
    );
  }
}

async function handleDeviation(ctx, { trip, bus, routeId, fix, realtime }) {
  const result = await geofenceService.evaluateDeviation(ctx, {
    tripId: trip._id,
    routeId,
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy,
  });

  if (result.recovered) {
    const resolved = await geofenceService.resolveDeviationOnRecovery(ctx, trip._id);
    if (resolved) {
      realtime?.broadcast?.(
        'bus:deviation-resolved',
        { tripId: String(trip._id), busId: String(trip.busId), fleetNumber: bus.fleetNumber },
        { schoolId: ctx.schoolId, busId: String(trip.busId), tripId: String(trip._id) },
      );
    }
    return;
  }

  // Only a *confirmed* deviation is reported: see the gates in geofenceService.
  if (!result.confirmed) return;

  const { event, created } = await geofenceService.openDeviation(ctx, {
    tripId: trip._id,
    busId: trip.busId,
    routeId,
    lat: fix.lat,
    lng: fix.lng,
    distance: result.distance,
    forSeconds: result.forSeconds,
  });

  if (created) {
    realtime?.broadcast?.(
      'bus:deviation',
      {
        deviationId: event.publicId,
        tripId: String(trip._id),
        busId: String(trip.busId),
        fleetNumber: bus.fleetNumber,
        distance: result.distance,
        forSeconds: result.forSeconds,
      },
      // School staff only: a parent cannot act on this, and the school should
      // decide what to tell them (docs/WORKFLOWS.md §4).
      { schoolId: ctx.schoolId },
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Authorisation                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Who may move a bus on the map.
 *
 * Deliberately stricter than a permission check. `tracking.publish` says the
 * role is allowed to report positions at all; these checks say this person, on
 * this device, may report for this trip.
 */
async function authorizeFix(ctx, fix, req) {
  const trip = await Trip.findOne({ _id: fix.tripId, schoolId: ctx.schoolId })
    .select('status busId routeId driverId caretakerId publicId')
    .lean();

  if (!trip) throw notFound('Trip');

  // A completed trip accepting positions would keep a finished bus moving.
  if (!isTripActive(trip.status)) throw tripNotActive(trip.status);

  const device = await deviceService.activeDeviceFor(ctx, fix.deviceId);

  if (!device) {
    throw new AppError(
      ERROR_CODES.DEVICE_NOT_REGISTERED,
      'This device is not registered for tracking.',
    );
  }
  if (device.status === 'REVOKED') throw deviceRevoked();

  /*
   * The device must belong to the bus running this trip. Without this, a
   * revoked-then-reregistered phone, or simply the wrong device, could report a
   * position for a bus it is nowhere near.
   */
  if (String(device.busId) !== String(trip.busId)) {
    throw new AppError(
      ERROR_CODES.DEVICE_NOT_REGISTERED,
      'This device is registered to a different bus.',
    );
  }

  // The reporter must be crew on this trip, not merely a driver somewhere.
  const staffId = req?.user?.staffId ? String(req.user.staffId) : null;
  const isCrew =
    staffId && (String(trip.driverId) === staffId || String(trip.caretakerId) === staffId);

  if (!isCrew) throw noActiveAssignment();

  const bus = await Bus.findById(trip.busId).select('fleetNumber').lean();

  return { trip, bus, device };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Which buses this principal is allowed to see positions for.
 *
 * Scoped here rather than at the route, because `live_location.view` is held by
 * parents as well as staff — a parent needs it to watch their own child's bus.
 * Gating the endpoint on that permission alone would hand every parent the
 * whole fleet, which is exactly what docs/SECURITY.md forbids: *do not expose a
 * global bus map to parents*.
 *
 * Returns null when the principal may see everything in their school.
 */
async function visibleBusIdsFor(ctx, principal) {
  if (!principal) return null;

  // School staff: the whole fleet.
  if (principal.permissions?.has?.(PERMISSIONS.TRIP_VIEW)) return null;

  // A contractor administrator: their own vehicles.
  if (principal.contractorId) {
    const buses = await Bus.find({ schoolId: ctx.schoolId, contractorId: principal.contractorId })
      .select('_id')
      .lean();
    return buses.map((b) => b._id);
  }

  /*
   * A parent: the buses their children are actually travelling on today, and
   * only while those trips are running. Not the fleet, not yesterday's bus.
   */
  if (principal.childStudentIds?.length) {
    const tripIds = await TripStudent.find({
      schoolId: ctx.schoolId,
      studentId: { $in: principal.childStudentIds },
    }).distinct('tripId');

    if (tripIds.length === 0) return [];

    const buses = await Trip.find({
      _id: { $in: tripIds },
      schoolId: ctx.schoolId,
      status: { $in: TRIP_ACTIVE_STATUSES },
    }).distinct('busId');

    return buses;
  }

  // Anything else sees nothing rather than everything.
  return [];
}

/**
 * Live positions, scoped to what the caller may see.
 *
 * Buses with no current fix are included with a null position and an OFFLINE
 * health, because "bus 3 is not reporting" is exactly what an operations screen
 * needs to show — omitting it would make the problem invisible.
 */
export async function fleetPositions(ctx, { busIds, principal } = {}) {
  const allowed = await visibleBusIdsFor(ctx, principal ?? ctx.actor);

  // An empty allowlist means "nothing", which is different from "no filter".
  if (allowed !== null && allowed.length === 0) return [];

  const filter = { schoolId: ctx.schoolId, status: { $ne: 'RETIRED' } };

  if (allowed !== null) filter._id = { $in: allowed };
  if (busIds?.length) {
    filter._id = allowed === null
      ? { $in: busIds }
      : { $in: allowed.filter((id) => busIds.map(String).includes(String(id))) };
  }

  const buses = await Bus.find(filter)
    .select('_id fleetNumber registrationNumber publicId status')
    .sort({ fleetNumber: 1 })
    .lean();

  const positions = await locationService.getLiveLocations(buses.map((b) => b._id));
  const byBus = new Map(positions.map((p) => [p.busId, p]));

  return buses.map((bus) => {
    const live = byBus.get(String(bus._id));

    return {
      busId: String(bus._id),
      publicId: bus.publicId,
      fleetNumber: bus.fleetNumber,
      registrationNumber: bus.registrationNumber,
      status: bus.status,
      position: live
        ? { lat: live.lat, lng: live.lng, speed: live.speed, heading: live.heading }
        : null,
      accuracy: live?.accuracy ?? null,
      health: live?.health ?? GPS_HEALTH.OFFLINE,
      ageSeconds: live?.ageSeconds ?? null,
      tripId: live?.tripId ?? null,
    };
  });
}

export const busPosition = (busId) => locationService.getLiveLocation(busId);

export default { ingest, fleetPositions, busPosition };
