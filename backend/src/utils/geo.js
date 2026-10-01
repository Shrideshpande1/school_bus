/**
 * Geospatial helpers.
 *
 * Coordinates are GeoJSON throughout: `[longitude, latitude]`, in that order.
 * Getting that pair backwards is the single most common bug in this kind of
 * system, so every boundary in the codebase goes through `toPoint()` /
 * `fromPoint()` rather than building the array by hand.
 */

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg) => (deg * Math.PI) / 180;

export const isValidLatitude = (lat) => Number.isFinite(lat) && lat >= -90 && lat <= 90;
export const isValidLongitude = (lng) => Number.isFinite(lng) && lng >= -180 && lng <= 180;

/** Build a GeoJSON Point from human-ordered lat/lng. */
export function toPoint(lat, lng) {
  if (!isValidLatitude(lat) || !isValidLongitude(lng)) {
    throw new RangeError(`Invalid coordinates: lat=${lat}, lng=${lng}`);
  }
  return { type: 'Point', coordinates: [lng, lat] };
}

/** Read a GeoJSON Point back into human-ordered lat/lng. */
export function fromPoint(point) {
  const coords = point?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  return { lat: coords[1], lng: coords[0] };
}

/**
 * Great-circle distance in metres (haversine).
 *
 * Accurate to well under a metre at the distances this application cares about
 * — geofence radii of 50-150m and corridor widths of ~150m — and far cheaper
 * than a geodesic solver.
 */
export function distanceMeters(a, b) {
  if (!a || !b) return Infinity;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLat = lat2 - lat1;
  const dLng = toRad(b.lng - a.lng);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Shortest distance in metres from point `p` to the segment `a`-`b`.
 *
 * Works in a local equirectangular projection around `p`. Over a segment a few
 * hundred metres long the distortion is negligible, and it avoids the cost and
 * edge cases of a spherical cross-track calculation.
 */
export function distanceToSegmentMeters(p, a, b) {
  const latRef = toRad(p.lat);
  const mPerDegLat = 111_132.92 - 559.82 * Math.cos(2 * latRef);
  const mPerDegLng = 111_412.84 * Math.cos(latRef) - 93.5 * Math.cos(3 * latRef);

  const px = p.lng * mPerDegLng;
  const py = p.lat * mPerDegLat;
  const ax = a.lng * mPerDegLng;
  const ay = a.lat * mPerDegLat;
  const bx = b.lng * mPerDegLng;
  const by = b.lat * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  // Degenerate segment: the two vertices coincide.
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);

  // Projection parameter, clamped to the segment rather than the infinite line.
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Shortest distance from a point to a polyline, plus which segment was closest.
 * Used for route-corridor deviation detection.
 *
 * @param {{lat:number,lng:number}} point
 * @param {Array<{lat:number,lng:number}>} path
 */
export function distanceToPathMeters(point, path) {
  if (!Array.isArray(path) || path.length === 0) {
    return { distance: Infinity, segmentIndex: -1 };
  }
  if (path.length === 1) {
    return { distance: distanceMeters(point, path[0]), segmentIndex: 0 };
  }

  let best = Infinity;
  let segmentIndex = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const d = distanceToSegmentMeters(point, path[i], path[i + 1]);
    if (d < best) {
      best = d;
      segmentIndex = i;
    }
  }
  return { distance: best, segmentIndex };
}

/** True when `point` lies within `radiusMeters` of `centre`. */
export const isWithinRadius = (point, centre, radiusMeters) =>
  distanceMeters(point, centre) <= radiusMeters;

/** Initial bearing in degrees (0 = north, clockwise). */
export function bearingDegrees(from, to) {
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** Interpolate a fraction along the segment a-b. Used by the GPS simulator. */
export function interpolate(a, b, fraction) {
  const t = Math.max(0, Math.min(1, fraction));
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** Total length of a polyline in metres. */
export const pathLengthMeters = (path) =>
  (path ?? []).reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + distanceMeters(path[i - 1], p)),
    0,
  );

/**
 * Naive ETA in seconds from a remaining distance and an average speed.
 * Intentionally simple: traffic-aware ETA is a Routes API concern, and this is
 * the fallback used when that is unavailable.
 */
export function etaSeconds(distanceM, speedKmh, { minSpeedKmh = 8 } = {}) {
  const speed = Math.max(speedKmh ?? 0, minSpeedKmh);
  return Math.round((distanceM / (speed * 1000)) * 3600);
}

export default {
  toPoint,
  fromPoint,
  distanceMeters,
  distanceToPathMeters,
  isWithinRadius,
  bearingDegrees,
  interpolate,
  pathLengthMeters,
  etaSeconds,
};
