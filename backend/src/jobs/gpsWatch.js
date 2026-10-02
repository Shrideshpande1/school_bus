/**
 * Stale-GPS escalation (docs/REALTIME.md).
 *
 * A bus that stops reporting sends nothing — there is no event to react to, so
 * something has to go looking. This sweep runs on a timer and asks, for every
 * trip currently running, how long since its bus last reported.
 *
 * It escalates rather than alarming:
 *
 *   30s  noted internally, nobody is told
 *   2m   the school is told
 *   5m   raised as critical
 *
 * The thresholds exist because a bus under a bridge and a bus whose device has
 * died look identical for the first thirty seconds, and a system that cannot
 * tell them apart will cry wolf several times per route. docs/REALTIME.md is
 * explicit: do not declare a bus stopped because one update is missing.
 *
 * Each level fires **once** per trip. State lives in Redis beside the trip's
 * other tracking state, so a bus dark for an hour produces two notifications,
 * not one every fifteen seconds.
 */
import { Trip } from '../models/Trip.js';
import { Bus } from '../models/Bus.js';
import { TripStudent } from '../models/TripStudent.js';
import { redis, keys } from '../config/redis.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { getLiveLocation } from '../services/locationService.js';
import { notify } from '../services/notificationService.js';
import { broadcast } from '../sockets/index.js';
import { TRIP_ACTIVE_STATUSES, NOTIFICATION_EVENT } from '../constants/domain.js';

const log = logger.child({ module: 'gpsWatch' });

const LEVEL = Object.freeze({ NONE: 0, WARNING: 1, ALERT: 2, CRITICAL: 3 });

/** How long a bus has been silent maps to how loudly to say so. */
function levelFor(ageSeconds) {
  if (ageSeconds >= env.GPS_STALE_CRITICAL_SECONDS) return LEVEL.CRITICAL;
  if (ageSeconds >= env.GPS_STALE_ALERT_SECONDS) return LEVEL.ALERT;
  if (ageSeconds >= env.GPS_STALE_WARNING_SECONDS) return LEVEL.WARNING;
  return LEVEL.NONE;
}

/**
 * One pass over every running trip.
 *
 * Returns a summary so the worker log says something useful on a quiet system
 * as well as a busy one.
 */
export async function sweepStaleDevices() {
  const trips = await Trip.find({ status: { $in: TRIP_ACTIVE_STATUSES } })
    .select('_id publicId schoolId busId startedAt')
    .lean();

  if (trips.length === 0) return { checked: 0, raised: 0 };

  let raised = 0;

  for (const trip of trips) {
    try {
      if (await evaluateTrip(trip)) raised += 1;
    } catch (err) {
      // One bad trip must not stop the sweep for the rest of the fleet.
      log.error({ err: err.message, tripId: String(trip._id) }, 'Stale check failed for a trip');
    }
  }

  if (raised > 0) log.warn({ checked: trips.length, raised }, 'Stale GPS escalations raised');

  return { checked: trips.length, raised };
}

async function evaluateTrip(trip) {
  const live = await getLiveLocation(trip.busId);

  /*
   * A trip that has never reported is measured from when it started, not
   * treated as silent forever. A bus whose crew started the trip thirty
   * seconds ago has not gone dark; it has not set off.
   */
  const ageSeconds = live
    ? live.ageSeconds
    : Math.round((Date.now() - new Date(trip.startedAt ?? Date.now()).getTime()) / 1000);

  const level = levelFor(ageSeconds);
  const stateKey = keys.staleState(trip._id);
  const previous = Number((await redis.get(stateKey)) ?? LEVEL.NONE);

  /* Recovered: the bus is reporting again. */
  if (level === LEVEL.NONE) {
    if (previous !== LEVEL.NONE) {
      await redis.del(stateKey);

      const bus = await Bus.findById(trip.busId).select('fleetNumber').lean();
      broadcast(
        'bus:gps-recovered',
        { tripId: String(trip._id), busId: String(trip.busId), fleetNumber: bus?.fleetNumber },
        { schoolId: String(trip.schoolId), busId: String(trip.busId) },
      );

      log.info({ trip: trip.publicId }, 'GPS recovered');
    }
    return false;
  }

  /* Only escalate upward. Each level is announced once. */
  if (level <= previous) return false;

  await redis.set(stateKey, String(level), 'EX', 12 * 3600);

  const bus = await Bus.findById(trip.busId).select('fleetNumber').lean();
  const fleetNumber = bus?.fleetNumber ?? 'A bus';
  const minutes = Math.round(ageSeconds / 60);

  /*
   * A warning is internal. Telling a school every time a bus passes through a
   * tunnel is how an alert becomes noise, and the whole escalation exists to
   * avoid that.
   */
  if (level === LEVEL.WARNING) {
    log.debug({ trip: trip.publicId, ageSeconds }, 'GPS stale: internal warning');
    return false;
  }

  broadcast(
    'bus:gps-stale',
    {
      tripId: String(trip._id),
      busId: String(trip.busId),
      fleetNumber,
      ageSeconds,
      level: level === LEVEL.CRITICAL ? 'CRITICAL' : 'ALERT',
    },
    { schoolId: String(trip.schoolId), busId: String(trip.busId) },
  );

  /*
   * School operations are told. Parents are not: "the bus has not reported its
   * position" is something a school can act on and a parent can only worry
   * about, and the children aboard are no less safe for a phone losing signal.
   */
  notify({
    event: NOTIFICATION_EVENT.GPS_SIGNAL_LOST,
    schoolId: String(trip.schoolId),
    notifyStaff: true,
    busId: String(trip.busId),
    busFleetNumber: fleetNumber,
    tripId: String(trip._id),
    detail: { minutes },
  });

  await Trip.updateOne(
    { _id: trip._id },
    {
      $push: {
        timeline: {
          at: new Date(),
          type: level === LEVEL.CRITICAL ? 'GPS_LOST_CRITICAL' : 'GPS_LOST',
          message: `No location from ${fleetNumber} for ${minutes} minute(s)`,
        },
      },
    },
  );

  const onboard = await TripStudent.countOnboard(trip._id);

  log.warn(
    { trip: trip.publicId, fleetNumber, ageSeconds, level, studentsOnboard: onboard },
    'Bus has stopped reporting its position',
  );

  return true;
}

export default { sweepStaleDevices };
