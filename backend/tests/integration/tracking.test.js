/**
 * Live tracking: ingest, geofencing, deviation detection and room access.
 *
 * Two properties matter most here, and neither is about the happy path.
 *
 * Deviation detection must not cry wolf. An alert that fires whenever a road
 * bends is worse than no alert, because the one that matters arrives looking
 * like the hundred that did not.
 *
 * And a parent must see their own child's bus and nothing else — not the fleet,
 * not another family's bus, not yesterday's.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip, submitChecklist, startTrip } from '../../src/services/tripService.js';
import { ingest, fleetPositions } from '../../src/services/trackingService.js';
import * as locationService from '../../src/services/locationService.js';
import { evaluateDeviation, evaluateStopGeofences } from '../../src/services/geofenceService.js';
import { canWatchBus, defaultRoomsFor } from '../../src/sockets/rooms.js';
import { effectivePermissions } from '../../src/middleware/authenticate.js';
import { LocationHistory } from '../../src/models/LocationHistory.js';
import { RouteDeviationEvent } from '../../src/models/RouteDeviationEvent.js';
import { BusDevice } from '../../src/models/BusDevice.js';
import { Bus } from '../../src/models/Bus.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Trip } from '../../src/models/Trip.js';
import { redis, keys } from '../../src/config/redis.js';
import {
  TRIP_TYPE,
  BUS_OWNERSHIP,
  CHECKLIST_ITEMS,
  GPS_HEALTH,
  GEOFENCE_EVENT,
  TRIP_STATUS,
} from '../../src/constants/domain.js';
import { env } from '../../src/config/env.js';

let fx;
let ctx;
let world;
let crewReq;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildTrackedTrip(fx.schoolA._id);
  crewReq = { user: { id: String(fx.caretakerA._id), fullName: 'Sneha Jadhav', staffId: world.caretakerStaffId } };
});

let counter = 0;

/**
 * A straight north-south route with three stops, a running trip, and a
 * registered device. Coordinates are around Latur, Maharashtra.
 */
async function buildTrackedTrip(schoolId) {
  const n = (counter += 1);

  const schoolClass = await SchoolClass.create({ schoolId, name: '5', level: 5, sections: [{ name: 'A' }] });

  // A straight line due north, so "off route" is unambiguous: east/west is off.
  const path = [
    [76.5600, 18.4000],
    [76.5600, 18.4100],
    [76.5600, 18.4200],
  ];

  const route = await Route.create({
    schoolId,
    name: `Tracked Route ${n}`,
    code: `TR${n}`,
    path: { type: 'LineString', coordinates: path },
    corridorMeters: 150,
  });

  const stops = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Latur Market', sequence: 1, geofenceRadiusMeters: 100, location: { type: 'Point', coordinates: [76.56, 18.4] } },
    { schoolId, routeId: route._id, name: 'Barshi Road', sequence: 2, geofenceRadiusMeters: 100, location: { type: 'Point', coordinates: [76.56, 18.41] } },
    { schoolId, routeId: route._id, name: 'School Gate', sequence: 3, isSchool: true, geofenceRadiusMeters: 100, location: { type: 'Point', coordinates: [76.56, 18.42] } },
  ]);

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `BUS-TR-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-GP-${1000 + n}`,
    chassisNumber: `GPSCHASSIS-${n}`,
    capacity: 40,
  });

  const student = await Student.create({
    schoolId,
    admissionNumber: `GPS-${n}`,
    firstName: 'Aarav',
    lastName: 'Deshpande',
    classId: schoolClass._id,
  });

  const localCtx = { schoolId: String(schoolId) };
  await assignStudent(localCtx, {
    studentId: student._id,
    busId: bus._id,
    routeId: route._id,
    pickupStopId: stops[0]._id,
    dropStopId: stops[0]._id,
  });

  // A caretaker staff id, so the crew check in authorizeFix can pass.
  const caretakerStaffId = String(bus._id);

  const { trip } = await createTrip(localCtx, {
    busId: bus._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    caretakerId: caretakerStaffId,
  });

  const req = { user: { id: String(schoolId), staffId: caretakerStaffId } };
  await submitChecklist(localCtx, trip._id, CHECKLIST_ITEMS.map((item) => ({ item, ok: true })), { req });
  await startTrip(localCtx, trip._id, { req });

  const device = await BusDevice.create({
    schoolId,
    busId: bus._id,
    deviceId: `device-${n}-abcdefgh`,
    label: 'Caretaker phone',
  });

  return { schoolClass, route, stops, bus, student, trip, device, caretakerStaffId, path };
}

const fixAt = (lat, lng, extra = {}) => ({
  tripId: world.trip._id,
  deviceId: world.device.deviceId,
  lat,
  lng,
  accuracy: 10,
  ...extra,
});

/* -------------------------------------------------------------------------- */

describe('ingest', () => {
  it('stores the position in Redis and reports it as live', async () => {
    const result = await ingest(ctx, fixAt(18.405, 76.56, { speed: 32 }), { req: crewReq });

    expect(result.accepted).toBe(true);
    expect(result.live.health).toBe(GPS_HEALTH.OK);

    const live = await locationService.getLiveLocation(world.bus._id);
    expect(live.lat).toBeCloseTo(18.405, 5);
    expect(live.speed).toBe(32);
    expect(live.tripId).toBe(String(world.trip._id));
  });

  it('flags a poor fix rather than refusing it', async () => {
    const result = await ingest(ctx, fixAt(18.405, 76.56, { accuracy: 400 }), { req: crewReq });

    // The position is still recorded: a vague position beats none.
    expect(result.accepted).toBe(true);
    expect(result.live.health).toBe(GPS_HEALTH.POOR_ACCURACY);
  });

  it('refuses a device that is not registered', async () => {
    await expect(
      ingest(ctx, { ...fixAt(18.405, 76.56), deviceId: 'never-seen-device' }, { req: crewReq }),
    ).rejects.toMatchObject({ code: 'DEVICE_NOT_REGISTERED' });
  });

  it('refuses a revoked device', async () => {
    await BusDevice.updateOne({ _id: world.device._id }, { $set: { status: 'REVOKED' } });

    await expect(ingest(ctx, fixAt(18.405, 76.56), { req: crewReq })).rejects.toMatchObject({
      code: 'DEVICE_NOT_REGISTERED',
    });
  });

  /** A device registered to bus 1 must not be able to move bus 2 on the map. */
  it('refuses a device registered to a different bus', async () => {
    const otherBus = await Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: 'BUS-OTHER-GP',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-GP-9999',
      chassisNumber: 'GPSCHASSIS-OTHER',
      capacity: 40,
    });
    await BusDevice.updateOne({ _id: world.device._id }, { $set: { busId: otherBus._id } });

    await expect(ingest(ctx, fixAt(18.405, 76.56), { req: crewReq })).rejects.toMatchObject({
      code: 'DEVICE_NOT_REGISTERED',
    });
  });

  it('refuses someone who is not crew on this trip', async () => {
    const stranger = { user: { id: String(fx.driverA._id), staffId: String(fx.driverA._id) } };

    await expect(ingest(ctx, fixAt(18.405, 76.56), { req: stranger })).rejects.toMatchObject({
      code: 'NO_ACTIVE_ASSIGNMENT',
    });
  });

  it('refuses a position for a trip that is not running', async () => {
    await Trip.updateOne({ _id: world.trip._id }, { $set: { status: TRIP_STATUS.COMPLETED } });

    await expect(ingest(ctx, fixAt(18.405, 76.56), { req: crewReq })).rejects.toMatchObject({
      code: 'TRIP_NOT_ACTIVE',
    });
  });

  it('cannot report a position for another school’s trip', async () => {
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    await expect(ingest(otherCtx, fixAt(18.405, 76.56), { req: crewReq })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

/** ADR-006: Redis for live state, sampled points for history. */
describe('history sampling', () => {
  it('writes one history point per sample window, not one per fix', async () => {
    const fix = { busId: world.bus._id, tripId: world.trip._id, lat: 18.405, lng: 76.56 };

    const first = await locationService.maybeRecordHistory(ctx, fix);
    const second = await locationService.maybeRecordHistory(ctx, fix);
    const third = await locationService.maybeRecordHistory(ctx, fix);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(third).toBe(false);
    expect(await LocationHistory.countDocuments({ tripId: world.trip._id })).toBe(1);
  });

  it('samples again once the window has passed', async () => {
    const fix = { busId: world.bus._id, tripId: world.trip._id, lat: 18.405, lng: 76.56 };

    await locationService.maybeRecordHistory(ctx, fix);
    // Expire the marker rather than waiting out the real window.
    await redis.del(keys.busLocationHistoryMark(world.bus._id));

    expect(await locationService.maybeRecordHistory(ctx, fix)).toBe(true);
    expect(await LocationHistory.countDocuments({ tripId: world.trip._id })).toBe(2);
  });

  it('computes the distance travelled along a recorded path', () => {
    const points = [
      { location: { coordinates: [76.56, 18.4] } },
      { location: { coordinates: [76.56, 18.41] } },
      { location: { coordinates: [76.56, 18.42] } },
    ];

    // Two legs of 0.01 degrees of latitude, about 1.11 km each.
    expect(locationService.pathDistanceKm(points)).toBeGreaterThan(2.1);
    expect(locationService.pathDistanceKm(points)).toBeLessThan(2.3);
    expect(locationService.pathDistanceKm([])).toBe(0);
  });
});

describe('GPS health', () => {
  it('escalates with age rather than flipping straight to an alarm', () => {
    expect(locationService.healthOf(5, 10)).toBe(GPS_HEALTH.OK);
    expect(locationService.healthOf(env.GPS_STALE_WARNING_SECONDS + 1, 10)).toBe(GPS_HEALTH.STALE_WARNING);
    expect(locationService.healthOf(env.GPS_STALE_ALERT_SECONDS + 1, 10)).toBe(GPS_HEALTH.STALE_ALERT);
    expect(locationService.healthOf(env.GPS_STALE_CRITICAL_SECONDS + 1, 10)).toBe(GPS_HEALTH.STALE_CRITICAL);
  });

  it('reports a wide fix as poor accuracy, not as stale', () => {
    expect(locationService.healthOf(2, env.GPS_ACCURACY_THRESHOLD_METERS + 50)).toBe(
      GPS_HEALTH.POOR_ACCURACY,
    );
  });
});

/**
 * The three gates from geofenceService: accuracy, distance, and duration.
 * Each exists to stop a false alarm.
 */
describe('route deviation', () => {
  const onRoute = { lat: 18.405, lng: 76.56 };
  // Roughly 500 m east of a north-south line — unambiguously off route.
  const offRoute = { lat: 18.405, lng: 76.5648 };

  const evaluate = (position, accuracy = 10) =>
    evaluateDeviation(ctx, {
      tripId: world.trip._id,
      routeId: world.route._id,
      accuracy,
      ...position,
    });

  it('does not flag a bus on its route', async () => {
    expect(await evaluate(onRoute)).toMatchObject({ deviating: false });
  });

  it('does not flag a bus just outside the corridor edge', async () => {
    // ~100 m east: outside nothing, well within the 150 m corridor.
    const result = await evaluate({ lat: 18.405, lng: 76.5609 });
    expect(result.deviating).toBe(false);
  });

  /** Gate one: a fix we cannot trust must not raise an alert about a building. */
  it('ignores an off-route position reported with poor accuracy', async () => {
    const result = await evaluate(offRoute, env.GPS_ACCURACY_THRESHOLD_METERS + 200);

    expect(result.deviating).toBe(false);
    expect(result.reason).toBe('POOR_ACCURACY');
  });

  /** Gate three: one sample off route is a parked lorry, not a wrong turn. */
  it('does not confirm a deviation on the first off-route fix', async () => {
    const result = await evaluate(offRoute);

    expect(result.deviating).toBe(true);
    expect(result.confirmed).toBe(false);
    expect(result.distance).toBeGreaterThan(150);
  });

  it('confirms only once the bus has stayed off route for the grace period', async () => {
    await evaluate(offRoute);

    // Backdate the first sighting rather than waiting out the grace period.
    const past = Date.now() - (env.ROUTE_DEVIATION_GRACE_SECONDS + 10) * 1000;
    await redis.set(keys.deviationState(world.trip._id), String(past), 'EX', 3600);

    const result = await evaluate(offRoute);
    expect(result.confirmed).toBe(true);
    expect(result.forSeconds).toBeGreaterThanOrEqual(env.ROUTE_DEVIATION_GRACE_SECONDS);
  });

  it('clears the timer when the bus returns, so a later wobble starts fresh', async () => {
    await evaluate(offRoute);

    const recovery = await evaluate(onRoute);
    expect(recovery.deviating).toBe(false);
    expect(recovery.recovered).toBe(true);

    // Back off route: first sighting again, not an instant confirmation.
    expect(await evaluate(offRoute)).toMatchObject({ confirmed: false });
  });

  it('opens one event for a continuing deviation, not one per fix', async () => {
    const past = Date.now() - (env.ROUTE_DEVIATION_GRACE_SECONDS + 10) * 1000;
    await redis.set(keys.deviationState(world.trip._id), String(past), 'EX', 3600);

    for (let i = 0; i < 5; i += 1) {
      const result = await evaluate(offRoute);
      if (result.confirmed) {
        await (await import('../../src/services/geofenceService.js')).openDeviation(ctx, {
          tripId: world.trip._id,
          busId: world.bus._id,
          routeId: world.route._id,
          lat: offRoute.lat,
          lng: offRoute.lng,
          distance: result.distance,
          forSeconds: result.forSeconds,
        });
      }
    }

    expect(await RouteDeviationEvent.countDocuments({ tripId: world.trip._id })).toBe(1);
  });

  it('moves the trip into ROUTE_DEVIATION when one is opened', async () => {
    const { openDeviation } = await import('../../src/services/geofenceService.js');

    await openDeviation(ctx, {
      tripId: world.trip._id,
      busId: world.bus._id,
      routeId: world.route._id,
      lat: offRoute.lat,
      lng: offRoute.lng,
      distance: 500,
      forSeconds: 200,
    });

    expect((await Trip.findById(world.trip._id).lean()).status).toBe(TRIP_STATUS.ROUTE_DEVIATION);
  });
});

describe('stop geofences', () => {
  const evaluate = (lat, lng, accuracy = 10) =>
    evaluateStopGeofences(ctx, {
      tripId: world.trip._id,
      routeId: world.route._id,
      lat,
      lng,
      accuracy,
    });

  it('reports approaching, then arrival, then departure', async () => {
    // ~250 m short of the first stop: inside the approach ring, outside the stop.
    const approaching = await evaluate(18.3978, 76.56);
    expect(approaching.map((e) => e.type)).toContain(GEOFENCE_EVENT.STOP_APPROACHING);

    const arriving = await evaluate(18.4, 76.56);
    expect(arriving.map((e) => e.type)).toContain(GEOFENCE_EVENT.BUS_AT_STOP);

    const leaving = await evaluate(18.4045, 76.56);
    expect(leaving.map((e) => e.type)).toContain(GEOFENCE_EVENT.BUS_LEFT_STOP);
  });

  /** A bus idling at a stop must not emit an arrival every five seconds. */
  it('emits each transition once', async () => {
    await evaluate(18.4, 76.56);
    const again = await evaluate(18.4, 76.56);
    const third = await evaluate(18.4, 76.56);

    expect(again).toHaveLength(0);
    expect(third).toHaveLength(0);
  });

  it('ignores a fix too inaccurate to place the bus', async () => {
    const events = await evaluate(18.4, 76.56, env.GPS_ACCURACY_THRESHOLD_METERS + 100);
    expect(events).toHaveLength(0);
  });
});

describe('the fleet view', () => {
  it('includes a bus that is not reporting, marked offline', async () => {
    const fleet = await fleetPositions(ctx);
    const bus = fleet.find((b) => String(b.busId) === String(world.bus._id));

    // Omitting it would make "bus 3 has gone dark" invisible, which is the
    // single thing an operations screen most needs to show.
    expect(bus).toBeTruthy();
    expect(bus.position).toBeNull();
    expect(bus.health).toBe(GPS_HEALTH.OFFLINE);
  });

  it('shows a reporting bus with its position', async () => {
    await ingest(ctx, fixAt(18.405, 76.56, { speed: 28 }), { req: crewReq });

    const fleet = await fleetPositions(ctx);
    const bus = fleet.find((b) => String(b.busId) === String(world.bus._id));

    expect(bus.position.lat).toBeCloseTo(18.405, 4);
    expect(bus.health).toBe(GPS_HEALTH.OK);
  });

  it('does not include another school’s buses', async () => {
    const otherWorld = await buildTrackedTrip(fx.schoolB._id);
    const fleet = await fleetPositions(ctx);

    expect(fleet.some((b) => String(b.busId) === String(otherWorld.bus._id))).toBe(false);
  });
});

/**
 * Scoping the fleet endpoint.
 *
 * `live_location.view` is held by parents as well as staff — they need it for
 * their own child's bus. Gating the endpoint on that permission alone handed
 * every parent the whole fleet, which is the leak docs/SECURITY.md names
 * explicitly. A browser test caught it; these pin it.
 */
describe('fleet visibility by role', () => {
  const principalFor = (userDoc, overrides = {}) => ({
    id: String(userDoc._id),
    role: userDoc.role,
    schoolId: userDoc.schoolId ? String(userDoc.schoolId) : null,
    contractorId: null,
    childStudentIds: [],
    permissions: effectivePermissions(userDoc),
    ...overrides,
  });

  /** A second bus, so "the whole fleet" and "one bus" are distinguishable. */
  function secondBus() {
    return Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: 'BUS-SECOND',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-GP-4242',
      chassisNumber: 'GPSCHASSIS-SECOND',
      capacity: 40,
    });
  }

  it('gives school staff the whole fleet', async () => {
    await secondBus();
    const fleet = await fleetPositions(ctx, { principal: principalFor(fx.adminA) });

    expect(fleet.length).toBe(2);
  });

  it('gives a parent only the bus their child is travelling on', async () => {
    await secondBus();

    const parent = principalFor(fx.parentA, { childStudentIds: [String(world.student._id)] });
    const fleet = await fleetPositions(ctx, { principal: parent });

    expect(fleet).toHaveLength(1);
    expect(String(fleet[0].busId)).toBe(String(world.bus._id));
  });

  it('gives a parent nothing when no child is on a running trip', async () => {
    await Trip.updateOne({ _id: world.trip._id }, { $set: { status: TRIP_STATUS.COMPLETED } });

    const parent = principalFor(fx.parentA, { childStudentIds: [String(world.student._id)] });

    expect(await fleetPositions(ctx, { principal: parent })).toHaveLength(0);
  });

  it('gives a parent with no children linked nothing at all', async () => {
    await secondBus();

    expect(await fleetPositions(ctx, { principal: principalFor(fx.parentA) })).toHaveLength(0);
  });

  it('gives a contractor administrator only their own vehicles', async () => {
    const contractor = await (await import('../../src/models/Contractor.js')).Contractor.create({
      schoolId: fx.schoolA._id,
      name: 'ABC Transport',
    });

    const contractorBus = await Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: 'BUS-CONTRACTED',
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
      registrationNumber: 'MH-24-GP-7777',
      chassisNumber: 'GPSCHASSIS-CONTRACTED',
      capacity: 40,
    });

    const principal = principalFor(fx.adminA, {
      contractorId: String(contractor._id),
      // A contractor admin does not hold trip.view, which is what grants the
      // whole fleet; strip it so this models the real role.
      permissions: new Set(
        [...effectivePermissions(fx.adminA)].filter((p) => p !== 'trip.view'),
      ),
    });

    const fleet = await fleetPositions(ctx, { principal });

    expect(fleet).toHaveLength(1);
    expect(String(fleet[0].busId)).toBe(String(contractorBus._id));
  });
});

/** docs/SECURITY.md: never expose a global bus map to parents. */
describe('socket room authorization', () => {
  const principalFor = (userDoc, overrides = {}) => ({
    id: String(userDoc._id),
    role: userDoc.role,
    schoolId: userDoc.schoolId ? String(userDoc.schoolId) : null,
    contractorId: null,
    childStudentIds: [],
    permissions: effectivePermissions(userDoc),
    ...overrides,
  });

  it('puts school staff in the school-wide room', () => {
    const rooms = defaultRoomsFor(principalFor(fx.adminA));
    expect(rooms).toContain(`school:${fx.schoolA._id}`);
  });

  /** The important half: a parent must not receive the school firehose. */
  it('does not put a parent in the school-wide room', () => {
    const rooms = defaultRoomsFor(principalFor(fx.parentA));

    expect(rooms).not.toContain(`school:${fx.schoolA._id}`);
    expect(rooms).toContain(`parent:${fx.parentA._id}`);
  });

  it('lets staff watch any bus in their own school', async () => {
    expect(await canWatchBus(principalFor(fx.adminA), world.bus._id)).toMatchObject({ allowed: true });
  });

  it('refuses staff watching another school’s bus', async () => {
    const result = await canWatchBus(principalFor(fx.adminB), world.bus._id);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('TENANT_MISMATCH');
  });

  it('lets a parent watch the bus their child is on today', async () => {
    const parent = principalFor(fx.parentA, { childStudentIds: [String(world.student._id)] });

    expect(await canWatchBus(parent, world.bus._id)).toMatchObject({ allowed: true });
  });

  it('refuses a parent watching a bus none of their children are on', async () => {
    const parent = principalFor(fx.parentA, { childStudentIds: ['507f1f77bcf86cd799439011'] });
    const result = await canWatchBus(parent, world.bus._id);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('NO_CHILD_ON_BUS');
  });

  it('refuses a parent with no children linked', async () => {
    expect(await canWatchBus(principalFor(fx.parentA), world.bus._id)).toMatchObject({
      allowed: false,
    });
  });
});
