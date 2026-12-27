/**
 * The funnel: a day cannot be half set up.
 *
 * The product used to let the pieces be assembled in any order and never said
 * when they failed to meet. A bus with no driver still produced a scheduled
 * trip; `crewTripsToday` matches a trip to a person by name, so that trip
 * belonged to nobody — the office saw a normal row on the board and the driver
 * saw an empty day with no start button, and no screen anywhere reconciled the
 * two. These tests are that rule, from both ends: refusing to make one, and
 * repairing the ones already made.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import {
  createTrip,
  assignCrew,
  dayReadiness,
  startTrip,
  submitChecklist,
  toServiceDate,
} from '../../src/services/tripService.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { Trip } from '../../src/models/Trip.js';
import { BUS_OWNERSHIP, CHECKLIST_ITEMS, CREW_MODE, TRIP_TYPE } from '../../src/constants/domain.js';

let fx;
let ctx;
let world;
let counter = 0;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildWorld(fx.schoolA._id);
});

/** A route with stops, a crewed coach, and the people to crew it. */
async function buildWorld(schoolId) {
  const n = (counter += 1);

  const route = await Route.create({ schoolId, name: `Route ${n}`, code: `RD${n}` });

  await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: 'Ganj Golai',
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
    firstName: 'Govind',
    lastName: 'Kale',
    phone: `+91 98000 ${10000 + n}`,
  });

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Vaishnavi',
    lastName: 'More',
    phone: `+91 98000 ${20000 + n}`,
  });

  const coach = await Bus.create({
    schoolId,
    fleetNumber: `COACH-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-RD-${1000 + n}`,
    chassisNumber: `RDBUS-${n}`,
    capacity: 40,
    defaultRouteId: route._id,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  return { route, driver, caretaker, coach };
}

const tomorrow = () => {
  const d = toServiceDate();
  d.setUTCDate(d.getUTCDate() + 1);
  return d;
};

describe('a trip is created crewed, or not at all', () => {
  it('takes the crew from the bus when none is named', async () => {
    const { trip } = await createTrip(ctx, {
      busId: world.coach._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.MORNING,
      serviceDate: tomorrow(),
    });

    expect(String(trip.driverId)).toBe(String(world.driver._id));
    expect(String(trip.caretakerId)).toBe(String(world.caretaker._id));
  });

  it('refuses when the bus has no driver and none is named', async () => {
    await Bus.findByIdAndUpdate(world.coach._id, { $set: { defaultDriverId: null } });

    await expect(
      createTrip(ctx, {
        busId: world.coach._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
        serviceDate: tomorrow(),
      }),
    ).rejects.toThrow(/needs a driver/i);
  });

  it('refuses a caretaker-carrying bus with no caretaker', async () => {
    await Bus.findByIdAndUpdate(world.coach._id, { $set: { defaultCaretakerId: null } });

    await expect(
      createTrip(ctx, {
        busId: world.coach._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
        serviceDate: tomorrow(),
      }),
    ).rejects.toThrow(/caretaker/i);

    expect(await Trip.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });
});

describe('assigning crew to a trip that has none', () => {
  /** The state a school that hired its driver after provisioning is already in. */
  const orphan = (status = 'SCHEDULED') =>
    Trip.create({
      schoolId: fx.schoolA._id,
      publicId: `TRIP-ORPHAN-${Date.now()}`,
      busId: world.coach._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.MORNING,
      serviceDate: tomorrow(),
      crewMode: CREW_MODE.DRIVER_AND_CARETAKER,
      status,
      driverId: null,
      caretakerId: null,
    });

  it('names both, and says so on the timeline', async () => {
    const trip = await orphan();

    const updated = await assignCrew(ctx, String(trip._id), {
      driverId: String(world.driver._id),
      caretakerId: String(world.caretaker._id),
    });

    expect(String(updated.driverId)).toBe(String(world.driver._id));
    expect(String(updated.caretakerId)).toBe(String(world.caretaker._id));
    expect(updated.timeline.at(-1).type).toBe('TRIP_CREW_ASSIGNED');
  });

  it('refuses to leave the caretaker empty on a bus that carries one', async () => {
    const trip = await orphan();

    await expect(
      assignCrew(ctx, String(trip._id), { driverId: String(world.driver._id) }),
    ).rejects.toThrow(/caretaker/i);
  });

  it('refuses another school’s driver', async () => {
    const trip = await orphan();
    const stranger = await Driver.create({
      schoolId: fx.schoolB._id,
      firstName: 'Not',
      lastName: 'Ours',
      phone: '+91 98000 33333',
    });

    await expect(
      assignCrew(ctx, String(trip._id), {
        driverId: String(stranger._id),
        caretakerId: String(world.caretaker._id),
      }),
    ).rejects.toThrow(/driver/i);
  });

  it('refuses once the trip is running — the crew on it is a record by then', async () => {
    const trip = await orphan('IN_TRANSIT');

    await expect(
      assignCrew(ctx, String(trip._id), {
        driverId: String(world.driver._id),
        caretakerId: String(world.caretaker._id),
      }),
    ).rejects.toThrow(/before it starts/i);
  });
});

describe('an uncrewed trip cannot start', () => {
  it('says who is missing rather than refusing the transition', async () => {
    const trip = await Trip.create({
      schoolId: fx.schoolA._id,
      publicId: 'TRIP-NOCREW-0001',
      busId: world.coach._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.MORNING,
      serviceDate: tomorrow(),
      crewMode: CREW_MODE.DRIVER_AND_CARETAKER,
      driverId: null,
      caretakerId: null,
    });

    await submitChecklist(ctx, String(trip._id), CHECKLIST_ITEMS.map((item) => ({ item, ok: true })));

    await expect(startTrip(ctx, String(trip._id))).rejects.toThrow(/no crew/i);
  });
});

describe('readiness', () => {
  it('reports a fully set-up bus as ready', async () => {
    const data = await dayReadiness(ctx, { serviceDate: tomorrow() });
    const bus = data.buses.find((b) => b.fleetNumber === world.coach.fleetNumber);

    expect(bus.ready).toBe(true);
    expect(bus.blockers).toEqual([]);
    // No children assigned yet: worth saying, not worth blocking a day over.
    expect(bus.warnings.map((w) => w.code)).toContain('STUDENTS');
  });

  it('names the missing driver, and the screen that adds one', async () => {
    await Bus.findByIdAndUpdate(world.coach._id, { $set: { defaultDriverId: null } });

    const data = await dayReadiness(ctx, { serviceDate: tomorrow() });
    const bus = data.buses.find((b) => b.fleetNumber === world.coach.fleetNumber);

    expect(bus.ready).toBe(false);
    expect(bus.blockers.map((b) => b.code)).toContain('DRIVER');
    expect(bus.blockers.find((b) => b.code === 'DRIVER').fix).toBe('/buses');
    expect(data.summary.blocked).toBeGreaterThan(0);
  });

  it('counts a crewless trip as one nobody can work', async () => {
    const day = tomorrow();

    await Trip.create({
      schoolId: fx.schoolA._id,
      publicId: 'TRIP-ORPHAN-COUNT',
      busId: world.coach._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.AFTERNOON,
      serviceDate: day,
      crewMode: CREW_MODE.DRIVER_AND_CARETAKER,
      driverId: null,
      caretakerId: null,
      // Cleared by the repair that runs before the report, unless the bus
      // cannot supply a crew either.
    });

    await Bus.findByIdAndUpdate(world.coach._id, { $set: { defaultDriverId: null } });

    const data = await dayReadiness(ctx, { serviceDate: day });
    expect(data.summary.tripsMissingCrew).toBe(1);
  });

  it('repairs a crewless trip from the bus before reporting it', async () => {
    const day = tomorrow();

    await Trip.create({
      schoolId: fx.schoolA._id,
      publicId: 'TRIP-ORPHAN-HEAL',
      busId: world.coach._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.AFTERNOON,
      serviceDate: day,
      crewMode: CREW_MODE.DRIVER_AND_CARETAKER,
      driverId: null,
      caretakerId: null,
    });

    const data = await dayReadiness(ctx, { serviceDate: day });

    expect(data.repaired).toBe(1);
    expect(data.summary.tripsMissingCrew).toBe(0);
  });

  it('never looks at another school', async () => {
    const data = await dayReadiness({ schoolId: String(fx.schoolB._id) }, { serviceDate: tomorrow() });
    expect(data.buses.map((b) => b.fleetNumber)).not.toContain(world.coach.fleetNumber);
  });
});
