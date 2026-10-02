/**
 * Live bus location (ADR-006, docs/REALTIME.md).
 *
 * Current position lives in Redis; MongoDB stores sampled history.
 *
 * The arithmetic is the whole argument. Eight buses reporting every five
 * seconds is ~1,400 writes an hour; a hundred schools with eight buses each is
 * 140,000. Writing every tick to MongoDB would spend the primary's write
 * capacity on data that is obsolete five seconds later and that nobody will
 * ever query. Redis holds the one value anybody actually reads — where the bus
 * is *now* — and a sampled point every 45 seconds is more than enough to draw
 * the route the bus took.
 *
 * Live state is also genuinely disposable: if Redis is lost, every bus reports
 * again within seconds. A boarding event is not, which is why that goes
 * straight to MongoDB in a transaction.
 */
import { redis, keys } from '../config/redis.js';
import { LocationHistory } from '../models/LocationHistory.js';
import { env } from '../config/env.js';
import { toPoint, distanceMeters } from '../utils/geo.js';
import { GPS_HEALTH } from '../constants/domain.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'location' });

/**
 * Write the current position.
 *
 * A hash rather than a serialised blob, so a reader can fetch one field and a
 * writer can update `lastSeenAt` without rewriting the position. TTL means a
 * bus that stops reporting disappears on its own rather than leaving a stale
 * marker on the map for the rest of the day.
 */
export async function setLiveLocation(busId, fix) {
  const key = keys.busLocation(busId);

  const payload = {
    lat: String(fix.lat),
    lng: String(fix.lng),
    speed: String(fix.speed ?? ''),
    heading: String(fix.heading ?? ''),
    accuracy: String(fix.accuracy ?? ''),
    tripId: String(fix.tripId ?? ''),
    deviceId: String(fix.deviceId ?? ''),
    // Both times: the device's claim, and when we actually received it.
    occurredAt: String(fix.occurredAt ?? new Date().toISOString()),
    receivedAt: new Date().toISOString(),
  };

  await redis
    .multi()
    .hset(key, payload)
    .expire(key, env.LIVE_LOCATION_TTL_SECONDS)
    .exec();

  return payload;
}

/** Current position for one bus, or null if it has not reported recently. */
export async function getLiveLocation(busId) {
  const raw = await redis.hgetall(keys.busLocation(busId));
  if (!raw || Object.keys(raw).length === 0) return null;

  return hydrate(busId, raw);
}

/** Current positions for several buses, in one round trip. */
export async function getLiveLocations(busIds) {
  if (busIds.length === 0) return [];

  // A pipeline rather than N awaits: a fleet view asks for every bus at once.
  const pipeline = redis.multi();
  for (const busId of busIds) pipeline.hgetall(keys.busLocation(busId));

  const results = await pipeline.exec();

  return busIds
    .map((busId, i) => {
      const [err, raw] = results[i];
      if (err || !raw || Object.keys(raw).length === 0) return null;
      return hydrate(busId, raw);
    })
    .filter(Boolean);
}

/** Turn the Redis hash (all strings) back into typed values plus derived health. */
function hydrate(busId, raw) {
  const num = (v) => (v === '' || v === undefined ? null : Number(v));
  const receivedAt = new Date(raw.receivedAt);
  const ageSeconds = Math.max(0, Math.round((Date.now() - receivedAt.getTime()) / 1000));

  return {
    busId: String(busId),
    lat: Number(raw.lat),
    lng: Number(raw.lng),
    speed: num(raw.speed),
    heading: num(raw.heading),
    accuracy: num(raw.accuracy),
    tripId: raw.tripId || null,
    deviceId: raw.deviceId || null,
    occurredAt: raw.occurredAt,
    receivedAt: raw.receivedAt,
    ageSeconds,
    health: healthOf(ageSeconds, num(raw.accuracy)),
  };
}

/**
 * How much to trust this fix.
 *
 * docs/REALTIME.md: a single missing update does not mean the bus has stopped.
 * The thresholds escalate rather than flipping straight to an alarm, because a
 * bus passing under a bridge and a bus whose device has died look identical for
 * the first thirty seconds.
 */
export function healthOf(ageSeconds, accuracy) {
  if (ageSeconds >= env.GPS_STALE_CRITICAL_SECONDS) return GPS_HEALTH.STALE_CRITICAL;
  if (ageSeconds >= env.GPS_STALE_ALERT_SECONDS) return GPS_HEALTH.STALE_ALERT;
  if (ageSeconds >= env.GPS_STALE_WARNING_SECONDS) return GPS_HEALTH.STALE_WARNING;
  if (accuracy !== null && accuracy > env.GPS_ACCURACY_THRESHOLD_METERS) return GPS_HEALTH.POOR_ACCURACY;
  return GPS_HEALTH.OK;
}

export const clearLiveLocation = (busId) => redis.del(keys.busLocation(busId));

/* -------------------------------------------------------------------------- */
/* Sampled history                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Persist a point, but only if enough time has passed since the last one.
 *
 * The sampling decision is made in Redis with a SET NX EX, not by reading the
 * last stored timestamp and comparing. Two ticks arriving together would both
 * pass a read-then-compare check and both write; `NX` lets exactly one win.
 *
 * Returns true when a point was written.
 */
export async function maybeRecordHistory(ctx, fix) {
  const markKey = keys.busLocationHistoryMark(fix.busId);

  // Only the first caller within the sample window gets the key.
  const won = await redis.set(markKey, '1', 'EX', env.GPS_HISTORY_SAMPLE_SECONDS, 'NX');
  if (won !== 'OK') return false;

  try {
    await LocationHistory.create({
      schoolId: ctx.schoolId,
      busId: fix.busId,
      tripId: fix.tripId ?? null,
      deviceId: fix.deviceId ?? null,
      location: toPoint(fix.lat, fix.lng),
      speed: fix.speed ?? null,
      heading: fix.heading ?? null,
      accuracy: fix.accuracy ?? null,
      recordedAt: new Date(),
    });
    return true;
  } catch (err) {
    // History is a convenience; losing a sample must not fail the live update.
    log.warn({ err: err.message, busId: String(fix.busId) }, 'Could not record a history point');
    return false;
  }
}

/**
 * The path a bus took, for replaying a trip on a map.
 * Points come back oldest first, which is the order a polyline wants.
 */
export function tripPath(ctx, tripId) {
  return LocationHistory.find({ schoolId: ctx.schoolId, tripId })
    .sort({ recordedAt: 1 })
    .select('location speed heading accuracy recordedAt')
    .lean();
}

/**
 * Total distance along a recorded path, in kilometres.
 * Computed rather than stored: it is only ever wanted after the fact.
 */
export function pathDistanceKm(points) {
  if (!points || points.length < 2) return 0;

  let metres = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1].location.coordinates;
    const b = points[i].location.coordinates;
    metres += distanceMeters({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
  }
  return Number((metres / 1000).toFixed(2));
}

export default {
  setLiveLocation,
  getLiveLocation,
  getLiveLocations,
  clearLiveLocation,
  maybeRecordHistory,
  tripPath,
  pathDistanceKm,
  healthOf,
};
