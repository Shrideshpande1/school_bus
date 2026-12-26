/**
 * GPS simulator.
 *
 * Drives seeded buses along their routes so live tracking can be demonstrated
 * and verified without a phone in a vehicle.
 *
 *   npm run simulate                 drive every running trip
 *   npm run simulate -- --speed 3    three times real time
 *   npm run simulate -- --deviate    take a wrong turn, to exercise detection
 *
 * It talks to the HTTP API exactly as a crew device does — signing in, posting
 * to `/tracking/ping` with a registered device id — rather than writing to
 * Redis directly. A simulator that bypassed the API would prove the map works
 * and nothing about whether ingest, authorisation or the socket fan-out do.
 */
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
// Registers every model, so `populate('busId')` can resolve its ref.
import '../models/index.js';
import { School } from '../models/School.js';
import { Trip } from '../models/Trip.js';
import { Route } from '../models/Route.js';
import { RouteStop } from '../models/RouteStop.js';
import { BusDevice } from '../models/BusDevice.js';
import { Caretaker } from '../models/Caretaker.js';
import { Driver } from '../models/Driver.js';
import { User } from '../models/User.js';
import { TRIP_ACTIVE_STATUSES } from '../constants/domain.js';
import { fromPoint, distanceMeters, interpolate, bearingDegrees, pathLengthMeters } from '../utils/geo.js';

const API = process.env.SIMULATOR_API ?? `http://localhost:${env.PORT}${env.API_PREFIX}`;
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const SPEED_MULTIPLIER = Number(arg('speed', '1'));
const DEVIATE = process.argv.includes('--deviate');
const TICK_MS = env.GPS_PING_INTERVAL_SECONDS * 1000;

/** A plausible school bus speed. Slow enough that stops are reached in order. */
const BUS_SPEED_KMH = 25;

const log = (...args) => console.error(...args);

/* -------------------------------------------------------------------------- */

async function signIn(email) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Sign-in failed for ${email}: ${body?.error?.message ?? res.status}`);
  }

  return (await res.json()).data.accessToken;
}

async function postFix(token, fix) {
  const res = await fetch(`${API}/tracking/ping`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(fix),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return { ok: false, error: body?.error?.code ?? res.status, message: body?.error?.message };
  }
  return { ok: true };
}

/**
 * The shape to drive along.
 *
 * Prefers the drawn path; falls back to the stops in order. Either way the
 * result is a list of waypoints to walk between.
 */
async function pathFor(trip) {
  const route = await Route.findById(trip.routeId).select('path name').lean();

  if (route?.path?.coordinates?.length >= 2) {
    return { name: route.name, points: route.path.coordinates.map(([lng, lat]) => ({ lat, lng })) };
  }

  const stops = await RouteStop.find({ routeId: trip.routeId, isActive: true })
    .sort({ sequence: 1 })
    .select('location')
    .lean();

  return { name: route?.name ?? 'route', points: stops.map((s) => fromPoint(s.location)).filter(Boolean) };
}

/**
 * Walk a polyline at a constant speed, yielding a position per tick.
 *
 * `startOffsetMetres` staggers buses that share a route. Two buses released
 * from the same stop at the same speed sit exactly on top of each other for the
 * whole run, which looks like one bus on the map and tells you nothing about
 * whether the fleet view works.
 */
function* drive(points, { metresPerTick, deviate, startOffsetMetres = 0 }) {
  let leg = 0;
  let along = startOffsetMetres;

  // Advance past any legs the offset already covers.
  while (leg < points.length - 1 && along >= distanceMeters(points[leg], points[leg + 1])) {
    along -= distanceMeters(points[leg], points[leg + 1]);
    leg += 1;
  }

  while (leg < points.length - 1) {
    along += metresPerTick;

    /*
     * Advance past any legs this tick has covered, re-measuring each one.
     *
     * Subtracting the *first* leg's length repeatedly is the obvious mistake
     * here, and it makes a bus with short legs cross the whole route in a
     * handful of ticks — which looked like the route being wrong rather than
     * the walk being wrong.
     */
    let legLength = distanceMeters(points[leg], points[leg + 1]);

    while (leg < points.length - 1 && along >= legLength) {
      along -= legLength;
      leg += 1;
      if (leg >= points.length - 1) break;
      legLength = distanceMeters(points[leg], points[leg + 1]);
    }

    if (leg >= points.length - 1) break;
    if (legLength === 0) {
      leg += 1;
      continue;
    }

    const position = interpolate(points[leg], points[leg + 1], along / legLength);

    /*
     * An optional wrong turn, roughly 40% of the way along: far enough east to
     * clear the corridor comfortably, so deviation detection has something
     * unambiguous to find.
     */
    if (deviate && leg >= Math.floor((points.length - 1) * 0.4)) {
      position.lng += 0.006;
    }

    yield {
      ...position,
      heading: bearingDegrees(points[leg], points[leg + 1]),
    };
  }
}

/* -------------------------------------------------------------------------- */

async function run() {
  if (env.isProduction) {
    log('Refusing to run against production.');
    process.exit(1);
  }

  await connectDatabase();

  const school = await School.findOne({ slug: 'xyz-public-school' }).lean();
  if (!school) {
    log('No demo school. Run: npm run seed');
    process.exit(1);
  }

  const trips = await Trip.find({
    schoolId: school._id,
    status: { $in: TRIP_ACTIVE_STATUSES },
  })
    .populate('busId', 'fleetNumber')
    .lean();

  if (trips.length === 0) {
    log('No running trips. Create one and start it:');
    log('  npm run seed:trip   then start it from the crew app');
    process.exit(1);
  }

  log(`Driving ${trips.length} trip(s) at ${SPEED_MULTIPLIER}x${DEVIATE ? ', with a deviation' : ''}.\n`);

  const runners = (await Promise.all(trips.map((trip) => prepare(trip, school)))).filter(Boolean);

  /*
   * Stagger buses that share a route, so they do not travel as one dot. Counted
   * per route rather than globally: a bus alone on its route should start at
   * its first stop.
   */
  const perRoute = new Map();
  for (const runner of runners) {
    const key = String(runner.trip.routeId);
    const index = perRoute.get(key) ?? 0;
    perRoute.set(key, index + 1);
    runner.startOffsetMetres = index * 600;
  }

  warnIfTooFastForDeviation(runners);

  await Promise.all(runners.map(driveTrip));

  log('\nAll trips finished their routes.');
}

/**
 * A deviation is confirmed only after the bus has been off route for
 * ROUTE_DEVIATION_GRACE_SECONDS of *real* time — the gate that stops a parked
 * lorry raising an alert. At high speed the run finishes before that elapses
 * and nothing is raised, which reads as a broken detector rather than a working
 * one. Say so rather than letting someone draw that conclusion.
 *
 * Measured from the actual route geometry: these routes are about 1.4 km, and a
 * hardcoded guess made the advice wrong in both directions.
 */
function warnIfTooFastForDeviation(runners) {
  if (!DEVIATE || runners.length === 0) return;

  const metresPerSecond = (BUS_SPEED_KMH * 1000) / 3600;
  // The shortest route finishes first, so it governs.
  const shortest = Math.min(...runners.map((r) => pathLengthMeters(r.points)));
  const runSeconds = Math.round(shortest / metresPerSecond / SPEED_MULTIPLIER);

  log(`  Shortest route: ${(shortest / 1000).toFixed(1)} km — about ${runSeconds}s at ${SPEED_MULTIPLIER}x.`);
  log(`  Deviations are confirmed after ${env.ROUTE_DEVIATION_GRACE_SECONDS}s off route.`);

  if (runSeconds < env.ROUTE_DEVIATION_GRACE_SECONDS * 1.4) {
    // 1.4x the grace period leaves room for the deviation to begin mid-route.
    const suggested = shortest / metresPerSecond / (env.ROUTE_DEVIATION_GRACE_SECONDS * 1.4);
    log(
      `  The run finishes first at this speed, so nothing will be raised. ` +
        `Use --speed ${suggested >= 1 ? Math.floor(suggested) : suggested.toFixed(2)} or slower.`,
    );
  }
  log('');
}

async function prepare(trip, school) {
  const device = await BusDevice.findOne({ schoolId: school._id, busId: trip.busId, status: 'ACTIVE' }).lean();

  if (!device) {
    log(`  ${trip.busId.fleetNumber}: no registered device — skipping.`);
    return null;
  }

  /*
   * Sign in as the crew member actually on this trip. Ingest checks that the
   * reporter is crew on the trip, so borrowing any other account would be
   * refused — which is the behaviour being demonstrated.
   */
  /*
   * The caretaker where there is one, the driver where there is not. A
   * driver-only van has no caretaker to borrow, and skipping it would leave
   * the one vehicle whose crew arrangement is worth demonstrating sitting
   * still in every simulated morning.
   */
  const caretaker = trip.caretakerId ? await Caretaker.findById(trip.caretakerId).lean() : null;
  const driver = !caretaker && trip.driverId ? await Driver.findById(trip.driverId).lean() : null;
  const crew = caretaker ?? driver;
  const user = crew?.userId ? await User.findById(crew.userId).lean() : null;

  if (!user) {
    log(`  ${trip.busId.fleetNumber}: no crew account linked to this trip — skipping.`);
    return null;
  }

  const { points, name } = await pathFor(trip);

  if (points.length < 2) {
    log(`  ${trip.busId.fleetNumber}: route has fewer than two points — skipping.`);
    return null;
  }

  const token = await signIn(user.email);

  return { trip, device, token, points, routeName: name };
}

async function driveTrip({ trip, device, token, points, routeName, startOffsetMetres = 0 }) {
  const fleetNumber = trip.busId.fleetNumber;
  const metresPerTick = (BUS_SPEED_KMH * 1000 * (TICK_MS / 3600_000)) * SPEED_MULTIPLIER;

  log(
    `  ${fleetNumber} on ${routeName}: ${points.length} waypoints` +
      (startOffsetMetres ? `, starting ${startOffsetMetres} m along` : ''),
  );

  let sent = 0;

  for (const position of drive(points, { metresPerTick, deviate: DEVIATE, startOffsetMetres })) {
    const result = await postFix(token, {
      tripId: String(trip._id),
      deviceId: device.deviceId,
      lat: Number(position.lat.toFixed(6)),
      lng: Number(position.lng.toFixed(6)),
      speed: BUS_SPEED_KMH,
      heading: Math.round(position.heading),
      // A plausible urban fix. Good enough to clear the accuracy gate.
      accuracy: 8 + Math.random() * 10,
    });

    if (!result.ok) {
      log(`  ${fleetNumber}: refused — ${result.error}: ${result.message}`);
      return;
    }

    sent += 1;
    if (sent % 10 === 0) log(`  ${fleetNumber}: ${sent} fixes sent`);

    await new Promise((r) => setTimeout(r, TICK_MS / SPEED_MULTIPLIER));
  }

  log(`  ${fleetNumber}: reached the end of its route after ${sent} fixes`);
}

/* Stop cleanly on Ctrl-C rather than leaving connections open. */
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  log('\nStopping…');
  await disconnectDatabase().catch(() => {});
  await disconnectRedis().catch(() => {});
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

run()
  .then(shutdown)
  .catch(async (err) => {
    log(`\nSimulator failed: ${err.message}`);
    await disconnectDatabase().catch(() => {});
    await disconnectRedis().catch(() => {});
    process.exit(1);
  });
