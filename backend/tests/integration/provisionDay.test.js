/**
 * Provisioning a day.
 *
 * A trip had to be created before it could be started, which made every school
 * morning depend on somebody in the office remembering. These tests cover the
 * rule that replaced it, and they are mostly about the things it must *not*
 * do: a trip carries a manifest of real children, so an unexpected one is
 * worse than a missing one. Nothing here throws when it goes wrong in
 * production — the day is simply empty, or full of runs nobody planned.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { ensureDayTrips, toServiceDate } from '../../src/services/tripService.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { Trip } from '../../src/models/Trip.js';
import { Holiday } from '../../src/models/Holiday.js';
import { School } from '../../src/models/School.js';
import { BUS_OWNERSHIP, BUS_STATUS, CREW_MODE } from '../../src/constants/domain.js';

let fx;
let ctx;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildWorld(fx.schoolA._id);
});

let counter = 0;

/** A route, a coach with a default route, and a bus with none. */
async function buildWorld(schoolId) {
  const n = (counter += 1);

  const route = await Route.create({ schoolId, name: `Route ${n}`, code: `PV${n}` });

  await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: 'Latur Market',
      sequence: 1,
      location: { type: 'Point', coordinates: [76.5604, 18.4088] },
    },
    {
      schoolId,
      routeId: route._id,
      name: 'School Gate',
      sequence: 2,
      isSchool: true,
      location: { type: 'Point', coordinates: [76.5804, 18.4288] },
    },
  ]);

  const driver = await Driver.create({
    schoolId,
    firstName: 'Rahul',
    lastName: 'Patil',
    phone: `+91 90000 ${80000 + n}`,
  });

  const routed = await Bus.create({
    schoolId,
    fleetNumber: `BUS-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-PV-${1000 + n}`,
    chassisNumber: `PVBUS-${n}`,
    capacity: 40,
    defaultRouteId: route._id,
    defaultDriverId: driver._id,
  });

  /* No default route: it has no business being given one. */
  const unrouted = await Bus.create({
    schoolId,
    fleetNumber: `SPARE-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-PV-${2000 + n}`,
    chassisNumber: `PVSPARE-${n}`,
    capacity: 40,
  });

  return { route, driver, routed, unrouted };
}

/** The coming Wednesday, so a test never depends on the day it is run. */
function nextWednesday() {
  const d = toServiceDate();
  d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7 || 7));
  return d;
}

function nextSunday() {
  const d = toServiceDate();
  d.setUTCDate(d.getUTCDate() + ((0 - d.getUTCDay() + 7) % 7 || 7));
  return d;
}

describe('ensureDayTrips', () => {
  it('creates a morning and an afternoon for each bus that has a route', async () => {
    const day = nextWednesday();

    const result = await ensureDayTrips(ctx, { serviceDate: day });

    expect(result.created).toBe(2);
    expect(result.skipped).toBeNull();

    const trips = await Trip.find({ schoolId: fx.schoolA._id, serviceDate: day }).lean();
    expect(trips).toHaveLength(2);
    expect(trips.map((t) => t.tripType).sort()).toEqual(['AFTERNOON', 'MORNING']);
    expect(trips.every((t) => String(t.busId) === String(world.routed._id))).toBe(true);
  });

  it('leaves a bus with no default route alone', async () => {
    await ensureDayTrips(ctx, { serviceDate: nextWednesday() });

    const spare = await Trip.countDocuments({ busId: world.unrouted._id });
    expect(spare).toBe(0);
  });

  it('is idempotent — a second look creates nothing', async () => {
    const day = nextWednesday();

    const first = await ensureDayTrips(ctx, { serviceDate: day });
    const second = await ensureDayTrips(ctx, { serviceDate: day });

    expect(first.created).toBe(2);
    expect(second.created).toBe(0);
    expect(second.skipped).toBe('already-provisioned');
    expect(await Trip.countDocuments({ schoolId: fx.schoolA._id, serviceDate: day })).toBe(2);
  });

  it('survives two crews opening the app at the same moment', async () => {
    const day = nextWednesday();

    const [a, b] = await Promise.all([
      ensureDayTrips(ctx, { serviceDate: day }),
      ensureDayTrips(ctx, { serviceDate: day }),
    ]);

    // Whichever order they resolve in, the day holds exactly one set.
    expect(a.created + b.created).toBe(2);
    expect(await Trip.countDocuments({ schoolId: fx.schoolA._id, serviceDate: day })).toBe(2);
  });

  it('does not run on a day the school does not operate', async () => {
    const result = await ensureDayTrips(ctx, { serviceDate: nextSunday() });

    expect(result.created).toBe(0);
    expect(result.skipped).toBe('not-an-operating-day');
  });

  it('runs on a Sunday for a school that says it does', async () => {
    await School.findByIdAndUpdate(fx.schoolA._id, {
      $set: { 'settings.operatingDays': [0, 1, 2, 3, 4, 5, 6] },
    });

    const result = await ensureDayTrips(ctx, { serviceDate: nextSunday() });
    expect(result.created).toBe(2);
  });

  it('does not run on a declared transport holiday', async () => {
    const day = nextWednesday();
    await Holiday.create({
      schoolId: fx.schoolA._id,
      name: 'Founders Day',
      date: day,
      affectsTransport: true,
      isActive: true,
    });

    const result = await ensureDayTrips(ctx, { serviceDate: day });

    expect(result.created).toBe(0);
    expect(result.skipped).toBe('holiday');
    expect(await Trip.countDocuments({ schoolId: fx.schoolA._id, serviceDate: day })).toBe(0);
  });

  it('does nothing when the school has turned it off', async () => {
    await School.findByIdAndUpdate(fx.schoolA._id, {
      $set: { 'settings.autoCreateTrips': false },
    });

    const result = await ensureDayTrips(ctx, { serviceDate: nextWednesday() });

    expect(result.created).toBe(0);
    expect(result.skipped).toBe('disabled');
  });

  it('skips a bus that is off the road', async () => {
    await Bus.findByIdAndUpdate(world.routed._id, { $set: { status: BUS_STATUS.BREAKDOWN } });

    const result = await ensureDayTrips(ctx, { serviceDate: nextWednesday() });
    expect(result.created).toBe(0);
  });

  /*
   * A one-person van with nobody named cannot record attendance at all, which
   * is the failure `crewMode` exists to end. It must not be provisioned into
   * existence and then discovered on a kerb.
   */
  it('skips a driver-only vehicle with no default driver', async () => {
    await Bus.findByIdAndUpdate(world.routed._id, {
      $set: { crewMode: CREW_MODE.DRIVER_ONLY, defaultDriverId: null, defaultCaretakerId: null },
    });

    const result = await ensureDayTrips(ctx, { serviceDate: nextWednesday() });
    expect(result.created).toBe(0);
  });

  it('never reaches another school', async () => {
    await ensureDayTrips(ctx, { serviceDate: nextWednesday() });

    expect(await Trip.countDocuments({ schoolId: fx.schoolB._id })).toBe(0);
  });
});
