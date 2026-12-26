/**
 * One-person vehicles.
 *
 * A minivan runs with a driver and nobody else, and before `crewMode` existed
 * the product had no way to say so: the trip ran, the manifest sat there, and
 * not one person aboard held `student.board`. These tests cover the rule that
 * replaced it — the driver owns the manifest on a vehicle declared
 * `DRIVER_ONLY`, and nowhere else — because the failure it guards against is
 * silent. Nothing throws when a child's boarding is never recorded; the record
 * is simply missing on the day somebody needs it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip, startTrip, submitChecklist, getTrip } from '../../src/services/tripService.js';
import { markBoarded } from '../../src/services/attendanceService.js';
import { updateBus } from '../../src/services/busService.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import {
  TRIP_TYPE,
  BUS_OWNERSHIP,
  CREW_MODE,
  CHECKLIST_ITEMS,
  MANIFEST_STATUS,
} from '../../src/constants/domain.js';
import { ROLES } from '../../src/constants/roles.js';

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

/**
 * A route, two vehicles — a coach with a caretaker and a van without one — two
 * drivers, and a child assigned to each vehicle.
 */
async function buildWorld(schoolId) {
  const n = (counter += 1);

  const schoolClass = await SchoolClass.create({
    schoolId,
    name: '5',
    level: 5,
    sections: [{ name: 'A' }],
  });
  const route = await Route.create({ schoolId, name: `Route ${n}`, code: `CM${n}` });

  const stops = await RouteStop.create([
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

  const [vanDriver, coachDriver] = await Driver.create([
    { schoolId, firstName: 'Vikram', lastName: 'Salunkhe', phone: `+91 90000 ${90000 + n}` },
    { schoolId, firstName: 'Rahul', lastName: 'Patil', phone: `+91 90000 ${91000 + n}` },
  ]);

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
    phone: `+91 90000 ${92000 + n}`,
  });

  const van = await Bus.create({
    schoolId,
    fleetNumber: `VAN-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-CM-${1000 + n}`,
    chassisNumber: `CMVAN-${n}`,
    capacity: 16,
    crewMode: CREW_MODE.DRIVER_ONLY,
    defaultDriverId: vanDriver._id,
  });

  const coach = await Bus.create({
    schoolId,
    fleetNumber: `BUS-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-CM-${2000 + n}`,
    chassisNumber: `CMBUS-${n}`,
    capacity: 40,
    defaultDriverId: coachDriver._id,
    defaultCaretakerId: caretaker._id,
  });

  const [vanChild, coachChild] = await Student.create([
    { schoolId, admissionNumber: `CM-${n}-1`, firstName: 'Aarav', lastName: 'D', classId: schoolClass._id },
    { schoolId, admissionNumber: `CM-${n}-2`, firstName: 'Anaya', lastName: 'D', classId: schoolClass._id },
  ]);

  const localCtx = { schoolId: String(schoolId) };
  await assignStudent(localCtx, {
    studentId: vanChild._id,
    busId: van._id,
    routeId: route._id,
    pickupStopId: stops[0]._id,
    dropStopId: stops[0]._id,
  });
  await assignStudent(localCtx, {
    studentId: coachChild._id,
    busId: coach._id,
    routeId: route._id,
    pickupStopId: stops[0]._id,
    dropStopId: stops[0]._id,
  });

  return { route, stops, van, coach, vanDriver, coachDriver, caretaker, vanChild, coachChild };
}

/** The context a signed-in driver arrives with. */
const asDriver = (driver) => ({
  schoolId: String(fx.schoolA._id),
  actor: { role: ROLES.DRIVER, staffId: String(driver._id), id: String(driver._id) },
});

const reqFor = (driver) => ({
  user: { id: String(driver._id), fullName: 'Driver', role: ROLES.DRIVER },
});

async function running(busId, { driverId, caretakerId } = {}) {
  const { trip } = await createTrip(ctx, {
    busId,
    routeId: world.route._id,
    tripType: TRIP_TYPE.MORNING,
    driverId,
    caretakerId,
  });

  await submitChecklist(ctx, trip._id, CHECKLIST_ITEMS.map((item) => ({ item, ok: true })));
  await startTrip(ctx, trip._id);

  return trip;
}

/* -------------------------------------------------------------------------- */

describe('declaring a vehicle driver-only', () => {
  it('refuses a caretaker on the vehicle record', async () => {
    const van = await Bus.findById(world.van._id);
    van.defaultCaretakerId = world.caretaker._id;

    await expect(van.save()).rejects.toThrow(/caretaker/i);
  });

  it('refuses switching a caretaker-carrying bus to driver-only on its own', async () => {
    await expect(
      updateBus(ctx, String(world.coach._id), { crewMode: CREW_MODE.DRIVER_ONLY }),
    ).rejects.toThrow(/caretaker/i);
  });

  it('allows the switch when the caretaker is cleared in the same change', async () => {
    const updated = await updateBus(ctx, String(world.coach._id), {
      crewMode: CREW_MODE.DRIVER_ONLY,
      defaultCaretakerId: null,
    });

    expect(updated.crewMode).toBe(CREW_MODE.DRIVER_ONLY);
    expect(updated.defaultCaretakerId ?? null).toBeNull();
  });
});

describe('creating a trip for a one-person vehicle', () => {
  it('freezes the crew mode onto the trip', async () => {
    const { trip } = await createTrip(ctx, {
      busId: world.van._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.MORNING,
      driverId: world.vanDriver._id,
    });

    expect(trip.crewMode).toBe(CREW_MODE.DRIVER_ONLY);
  });

  it("falls back to the vehicle's own driver when none is named", async () => {
    const { trip } = await createTrip(ctx, {
      busId: world.van._id,
      routeId: world.route._id,
      tripType: TRIP_TYPE.MORNING,
    });

    expect(String(trip.driverId)).toBe(String(world.vanDriver._id));
  });

  it('refuses a caretaker, rather than dropping them silently', async () => {
    await expect(
      createTrip(ctx, {
        busId: world.van._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
        caretakerId: world.caretaker._id,
      }),
    ).rejects.toThrow(/driver only/i);
  });

  it('refuses a van with nobody to drive it', async () => {
    await Bus.updateOne({ _id: world.van._id }, { $set: { defaultDriverId: null } });

    await expect(
      createTrip(ctx, {
        busId: world.van._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
      }),
    ).rejects.toThrow(/record attendance/i);
  });
});

describe('who may work the manifest', () => {
  it('lets the van driver mark their own passenger aboard', async () => {
    const trip = await running(world.van._id, { driverId: world.vanDriver._id });

    const { event } = await markBoarded(
      asDriver(world.vanDriver),
      {
        tripId: trip._id,
        studentId: world.vanChild._id,
        clientEventId: 'van-board-1',
        location: { lat: 18.4088, lng: 76.5604 },
      },
      { req: reqFor(world.vanDriver) },
    );

    expect(event.eventType).toBe('ONBOARD');

    const seen = await getTrip(asDriver(world.vanDriver), trip._id);
    expect(seen.canManageManifest).toBe(true);
    expect(seen.manifest[0].status).toBe(MANIFEST_STATUS.ONBOARD);
  });

  it('refuses the driver of a bus that carries a caretaker', async () => {
    const trip = await running(world.coach._id, {
      driverId: world.coachDriver._id,
      caretakerId: world.caretaker._id,
    });

    await expect(
      markBoarded(
        asDriver(world.coachDriver),
        {
          tripId: trip._id,
          studentId: world.coachChild._id,
          clientEventId: 'coach-board-1',
          location: { lat: 18.4088, lng: 76.5604 },
        },
        { req: reqFor(world.coachDriver) },
      ),
    ).rejects.toThrow(/caretaker records attendance/i);
  });

  it('tells that driver so before they tap anything', async () => {
    const trip = await running(world.coach._id, {
      driverId: world.coachDriver._id,
      caretakerId: world.caretaker._id,
    });

    const seen = await getTrip(asDriver(world.coachDriver), trip._id);

    // The list is readable — "who is on my bus" is a safety question — but not
    // workable, and the screen is told which before it draws a single button.
    expect(seen.manifest).toHaveLength(1);
    expect(seen.canManageManifest).toBe(false);
  });

  it("refuses a driver who is not this van's driver", async () => {
    const trip = await running(world.van._id, { driverId: world.vanDriver._id });

    await expect(
      markBoarded(
        asDriver(world.coachDriver),
        {
          tripId: trip._id,
          studentId: world.vanChild._id,
          clientEventId: 'van-board-wrong-driver',
          location: { lat: 18.4088, lng: 76.5604 },
        },
        { req: reqFor(world.coachDriver) },
      ),
    ).rejects.toThrow(/not the driver of this trip/i);
  });

  it('leaves the caretaker untouched on a two-crew bus', async () => {
    const trip = await running(world.coach._id, {
      driverId: world.coachDriver._id,
      caretakerId: world.caretaker._id,
    });

    const caretakerCtx = {
      schoolId: String(fx.schoolA._id),
      actor: { role: ROLES.CARETAKER, staffId: String(world.caretaker._id) },
    };

    const { event } = await markBoarded(
      caretakerCtx,
      {
        tripId: trip._id,
        studentId: world.coachChild._id,
        clientEventId: 'coach-board-caretaker',
        location: { lat: 18.4088, lng: 76.5604 },
      },
      { req: { user: { id: String(world.caretaker._id), role: ROLES.CARETAKER } } },
    );

    expect(event.eventType).toBe('ONBOARD');
  });
});
