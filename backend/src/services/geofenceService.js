/**
 * Stop geofencing and route-deviation detection (docs/REALTIME.md §deviation).
 *
 * Both of these exist to assist people, not to replace them. A geofence can say
 * the bus is at a stop; it cannot say which child got on, so boarding still
 * requires a human tap. Deviation detection can say the bus is off its usual
 * road; it cannot say whether that is a diversion, a breakdown or a wrong turn,
 * so it raises a flag for someone to interpret.
 *
 * Not crying wolf is the hard part. A naive implementation — "is the bus more
 * than N metres from the line" — fires every time a road bends, every time GPS
 * bounces off a building, and every time a bus legitimately pulls over. An
 * alert that fires constantly is an alert nobody reads, and that is worse than
 * no alert at all, because the one that matters arrives looking like the
 * hundred that did not.
 *
 * So a deviation must clear three gates before anyone is told:
 *   1. the fix is accurate enough to believe;
 *   2. the bus is outside the corridor, not merely near its edge;
 *   3. it has stayed outside for a grace period, not for one sample.
 */
import { redis, keys } from '../config/redis.js';
import { RouteStop } from '../models/RouteStop.js';
import { Route } from '../models/Route.js';
import { RouteDeviationEvent } from '../models/RouteDeviationEvent.js';
import { Trip } from '../models/Trip.js';
import { env } from '../config/env.js';
import { distanceMeters, distanceToPathMeters, fromPoint, toPoint } from '../utils/geo.js';
import { GEOFENCE_EVENT, DEVIATION_STATUS, TRIP_STATUS } from '../constants/domain.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'geofence' });

/* -------------------------------------------------------------------------- */
/* Stop geofences                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Work out which stop events this fix implies.
 *
 * State per stop is kept in Redis, because the question is "did we just cross a
 * boundary" and that needs to know where the bus was a moment ago. Transitions
 * are emitted once each, so a bus idling at a stop does not produce an arrival
 * event every five seconds.
 *
 * @returns {Promise<Array<{type: string, stop: object, distance: number}>>}
 */
export async function evaluateStopGeofences(ctx, { tripId, routeId, lat, lng, accuracy }) {
  // A fix we do not trust must not move the state machine on.
  if (accuracy != null && accuracy > env.GPS_ACCURACY_THRESHOLD_METERS) return [];

  const stops = await RouteStop.find({ schoolId: ctx.schoolId, routeId, isActive: true })
    .sort({ sequence: 1 })
    .lean();

  const position = { lat, lng };
  const events = [];

  for (const stop of stops) {
    const centre = fromPoint(stop.location);
    if (!centre) continue;

    const distance = distanceMeters(position, centre);
    const radius = stop.geofenceRadiusMeters ?? env.DEFAULT_STOP_GEOFENCE_METERS;

    /*
     * "Approaching" is a wider ring than "at". Two separate radii rather than
     * one, because a parent wants a few minutes' warning to walk their child to
     * the stop, and "the bus is here" arrives too late to be useful.
     */
    const approachRadius = radius * 3;

    const stateKey = keys.stopGeofenceState(tripId, stop._id);
    const previous = (await redis.get(stateKey)) ?? 'OUTSIDE';

    let next = previous;

    if (distance <= radius) {
      next = 'INSIDE';
    } else if (distance <= approachRadius) {
      next = previous === 'INSIDE' ? 'LEAVING' : 'APPROACHING';
    } else {
      next = previous === 'INSIDE' || previous === 'LEAVING' ? 'LEFT' : 'OUTSIDE';
    }

    if (next !== previous) {
      const type = transitionToEvent(previous, next);
      if (type) events.push({ type, stop, distance: Math.round(distance) });

      // Held well past the trip so a bus returning to a stop does not re-fire.
      await redis.set(stateKey, next, 'EX', 6 * 3600);
    }
  }

  return events;
}

/** Map a state change to a domain event, or null when it is not worth reporting. */
function transitionToEvent(previous, next) {
  if (next === 'APPROACHING' && previous === 'OUTSIDE') return GEOFENCE_EVENT.STOP_APPROACHING;
  if (next === 'INSIDE') return GEOFENCE_EVENT.BUS_AT_STOP;
  // Only count as "left" if it was genuinely there first.
  if (next === 'LEFT' && (previous === 'INSIDE' || previous === 'LEAVING')) {
    return GEOFENCE_EVENT.BUS_LEFT_STOP;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Route deviation                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Decide whether this fix represents a real deviation.
 *
 * Returns `{ deviating, distance, confirmed }`. `confirmed` is true only once
 * the bus has been outside the corridor continuously for the grace period —
 * that is the moment anyone is told.
 */
export async function evaluateDeviation(ctx, { tripId, routeId, lat, lng, accuracy }) {
  /*
   * Gate one. A fix accurate to ±300m can place a bus on the next street while
   * it sits exactly where it should be. Acting on it would generate an alert
   * caused entirely by a tall building.
   */
  if (accuracy != null && accuracy > env.GPS_ACCURACY_THRESHOLD_METERS) {
    return { deviating: false, reason: 'POOR_ACCURACY', accuracy };
  }

  const corridor = await corridorFor(ctx, routeId);
  if (!corridor || corridor.path.length < 2) {
    // No drawn path and too few stops to infer one; nothing to deviate from.
    return { deviating: false, reason: 'NO_ROUTE_GEOMETRY' };
  }

  const { distance } = distanceToPathMeters({ lat, lng }, corridor.path);

  // Gate two: outside the corridor, and by more than the fix's own uncertainty.
  const threshold = corridor.corridorMeters + (accuracy ?? 0);
  const outside = distance > threshold;

  const stateKey = keys.deviationState(tripId);

  if (!outside) {
    // Back on route. Clear the timer so a later wobble starts fresh.
    const had = await redis.getdel(stateKey);
    return {
      deviating: false,
      distance: Math.round(distance),
      recovered: Boolean(had),
    };
  }

  /*
   * Gate three. Record when the bus first went outside and compare against the
   * grace period. A bus pulling around a parked lorry is outside the corridor
   * for seconds; a bus that has taken the wrong road stays outside.
   */
  const now = Date.now();
  const firstSeen = await redis.get(stateKey);

  if (!firstSeen) {
    await redis.set(stateKey, String(now), 'EX', 6 * 3600);
    return { deviating: true, confirmed: false, distance: Math.round(distance), forSeconds: 0 };
  }

  const forSeconds = Math.round((now - Number(firstSeen)) / 1000);

  return {
    deviating: true,
    confirmed: forSeconds >= env.ROUTE_DEVIATION_GRACE_SECONDS,
    distance: Math.round(distance),
    forSeconds,
  };
}

/**
 * The shape to measure against.
 *
 * Prefers the drawn path. Falls back to the stop-to-stop line, which is a
 * cruder approximation — a straight line between two stops on a curved road is
 * not the road — so the corridor is widened to compensate rather than
 * generating alerts about the curve.
 */
async function corridorFor(ctx, routeId) {
  const route = await Route.findOne({ _id: routeId, schoolId: ctx.schoolId })
    .select('path corridorMeters')
    .lean();

  if (!route) return null;

  if (route.path?.coordinates?.length >= 2) {
    return {
      path: route.path.coordinates.map(([lng, lat]) => ({ lat, lng })),
      corridorMeters: route.corridorMeters ?? env.ROUTE_CORRIDOR_METERS,
    };
  }

  const stops = await RouteStop.find({ schoolId: ctx.schoolId, routeId, isActive: true })
    .sort({ sequence: 1 })
    .select('location')
    .lean();

  if (stops.length < 2) return null;

  return {
    path: stops.map((s) => fromPoint(s.location)).filter(Boolean),
    // Doubled: the stop-to-stop line cuts corners the real road does not.
    corridorMeters: (route.corridorMeters ?? env.ROUTE_CORRIDOR_METERS) * 2,
  };
}

/**
 * Open a deviation event, once.
 *
 * Returns the existing open event if there is one, so a bus that stays off
 * route for ten minutes produces one record for someone to resolve rather than
 * a hundred.
 */
export async function openDeviation(ctx, { tripId, busId, routeId, lat, lng, distance, forSeconds }) {
  const existing = await RouteDeviationEvent.findOne({
    schoolId: ctx.schoolId,
    tripId,
    status: { $in: [DEVIATION_STATUS.DETECTED, DEVIATION_STATUS.ACKNOWLEDGED] },
  }).lean();

  if (existing) return { event: existing, created: false };

  const event = await RouteDeviationEvent.create({
    schoolId: ctx.schoolId,
    tripId,
    busId,
    routeId,
    detectedAt: new Date(),
    location: toPoint(lat, lng),
    distanceFromRouteMeters: Math.round(distance),
    durationSeconds: forSeconds,
    status: DEVIATION_STATUS.DETECTED,
  });

  await Trip.updateOne(
    { _id: tripId, status: TRIP_STATUS.IN_TRANSIT },
    {
      $set: { status: TRIP_STATUS.ROUTE_DEVIATION },
      $push: {
        timeline: {
          at: new Date(),
          type: 'ROUTE_DEVIATION_DETECTED',
          message: `Bus is ${Math.round(distance)} m off route and has been for ${forSeconds}s`,
          location: toPoint(lat, lng),
        },
      },
    },
  );

  log.warn(
    { tripId: String(tripId), distance: Math.round(distance), forSeconds },
    'Route deviation detected',
  );

  return { event: event.toObject(), created: true };
}

/** Close the open deviation when the bus returns to its corridor. */
export async function resolveDeviationOnRecovery(ctx, tripId) {
  const open = await RouteDeviationEvent.findOne({
    schoolId: ctx.schoolId,
    tripId,
    status: { $in: [DEVIATION_STATUS.DETECTED, DEVIATION_STATUS.ACKNOWLEDGED, DEVIATION_STATUS.AUTHORIZED] },
  });

  if (!open) return null;

  open.status = DEVIATION_STATUS.RESOLVED;
  open.resolvedAt = new Date();
  open.resolutionNote = 'Bus returned to its route';
  await open.save();

  await Trip.updateOne(
    { _id: tripId, status: TRIP_STATUS.ROUTE_DEVIATION },
    {
      $set: { status: TRIP_STATUS.IN_TRANSIT },
      $push: {
        timeline: {
          at: new Date(),
          type: 'ROUTE_DEVIATION_RESOLVED',
          message: 'Bus returned to its route',
        },
      },
    },
  );

  return open.toObject();
}

export default {
  evaluateStopGeofences,
  evaluateDeviation,
  openDeviation,
  resolveDeviationOnRecovery,
};
