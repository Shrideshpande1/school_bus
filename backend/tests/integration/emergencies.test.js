/**
 * Emergencies (docs/WORKFLOWS.md §5).
 *
 * Two properties, pulling in opposite directions, and both have to hold.
 *
 * Raising one must be unobstructed: no required description, no confirmation,
 * nothing that can refuse a crew member under pressure.
 *
 * Closing one must be deliberate: a note is required, crews cannot do it, and
 * the record survives permanently.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, models } from '../helpers/fixtures.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip, submitChecklist, startTrip } from '../../src/services/tripService.js';
import { markBoarded } from '../../src/services/attendanceService.js';
import {
  raiseEmergency,
  acknowledge,
  addUpdate,
  resolveEmergency,
  listEmergencies,
  openEmergencies,
  getEmergency,
} from '../../src/services/emergencyService.js';
import { EmergencyEvent } from '../../src/models/EmergencyEvent.js';
import { Trip } from '../../src/models/Trip.js';
import { Bus } from '../../src/models/Bus.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Driver } from '../../src/models/Driver.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import {
  TRIP_TYPE,
  TRIP_STATUS,
  BUS_OWNERSHIP,
  CHECKLIST_ITEMS,
  EMERGENCY_TYPE,
  INCIDENT_STATUS,
} from '../../src/constants/domain.js';

let fx;
let ctx;
let world;
let crewReq;
let adminReq;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  crewReq = { user: { id: String(fx.caretakerA._id), fullName: 'Sneha Jadhav', role: 'CARETAKER' } };
  adminReq = { user: { id: String(fx.adminA._id), fullName: 'Priya Kulkarni', role: 'SCHOOL_ADMIN' } };
  world = await buildRunningTrip();
});

let counter = 0;

/** A running trip with two children, one of them already aboard. */
async function buildRunningTrip() {
  const n = (counter += 1);
  const schoolId = fx.schoolA._id;

  const schoolClass = await SchoolClass.create({ schoolId, name: `Class ${n}`, level: 5, sections: [{ name: 'A' }] });
  const route = await Route.create({ schoolId, name: `Emergency Route ${n}`, code: `ER${n}` });

  const stops = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Latur Market', sequence: 1, location: { type: 'Point', coordinates: [76.5604, 18.4088] } },
    { schoolId, routeId: route._id, name: 'School Gate', sequence: 2, isSchool: true, location: { type: 'Point', coordinates: [76.5804, 18.4288] } },
  ]);

  // Crewed: a trip is refused without a driver, and without a caretaker on a
  // bus that carries one.
  const driver = await Driver.create({
    schoolId,
    firstName: 'Rahul',
    lastName: 'Patil',
    phone: `+91 94000 ${10000 + n}`,
  });

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
    phone: `+91 94000 ${20000 + n}`,
  });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `BUS-EM-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-EM-${1000 + n}`,
    chassisNumber: `EMGCHASSIS-${n}`,
    capacity: 40,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  const students = await Student.create([
    { schoolId, admissionNumber: `EMG-${n}-1`, firstName: 'Aarav', lastName: 'Deshpande', classId: schoolClass._id },
    { schoolId, admissionNumber: `EMG-${n}-2`, firstName: 'Anaya', lastName: 'Shinde', classId: schoolClass._id },
  ]);

  for (const student of students) {
    await assignStudent(ctx, {
      studentId: student._id,
      busId: bus._id,
      routeId: route._id,
      pickupStopId: stops[0]._id,
      dropStopId: stops[0]._id,
    });
  }

  const { trip } = await createTrip(ctx, {
    busId: bus._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    caretakerId: fx.caretakerA._id,
  });

  await submitChecklist(ctx, trip._id, CHECKLIST_ITEMS.map((item) => ({ item, ok: true })), { req: crewReq });
  await startTrip(ctx, trip._id, { req: crewReq });

  // One child aboard, one not — so "who was on board" has a right answer.
  await markBoarded(
    ctx,
    {
      tripId: trip._id,
      studentId: students[0]._id,
      clientEventId: `emg-board-${n}`,
      location: { lat: 18.4088, lng: 76.5604 },
    },
    { req: crewReq },
  );

  return { bus, route, stops, students, trip };
}

const raise = (overrides = {}) =>
  raiseEmergency(
    ctx,
    {
      type: EMERGENCY_TYPE.MEDICAL,
      location: { lat: 18.402, lng: 76.5548 },
      tripId: world.trip._id,
      ...overrides,
    },
    { req: crewReq },
  );

/* -------------------------------------------------------------------------- */

describe('raising one', () => {
  it('records it with no description required', async () => {
    const { emergency } = await raise();

    expect(emergency.publicId).toMatch(/^EMG-/);
    expect(emergency.status).toBe(INCIDENT_STATUS.OPEN);
    expect(emergency.description).toBeUndefined();
    expect(emergency.location.coordinates).toEqual([76.5548, 18.402]);
  });

  /** The first question anyone asks, frozen so it cannot drift. */
  it('freezes how many children were aboard at that moment', async () => {
    const { emergency, studentsOnboard } = await raise();

    expect(studentsOnboard).toBe(1);
    expect(emergency.studentsOnboard).toBe(1);
    expect(emergency.studentIds).toHaveLength(1);
    expect(String(emergency.studentIds[0])).toBe(String(world.students[0]._id));
  });

  it('does not change that count when the manifest changes afterwards', async () => {
    const { emergency } = await raise();

    await markBoarded(
      ctx,
      {
        tripId: world.trip._id,
        studentId: world.students[1]._id,
        clientEventId: 'emg-later-board',
        location: { lat: 18.4088, lng: 76.5604 },
      },
      { req: crewReq },
    );

    const stored = await EmergencyEvent.findById(emergency._id).lean();
    expect(stored.studentsOnboard).toBe(1);
  });

  it('records who raised it, and their role', async () => {
    const { emergency } = await raise();

    expect(String(emergency.triggeredBy)).toBe(String(fx.caretakerA._id));
    expect(emergency.triggeredByName).toBe('Sneha Jadhav');
    expect(emergency.triggeredByRole).toBe('CARETAKER');
  });

  it('moves the trip into EMERGENCY and says so on the timeline', async () => {
    await raise();

    const trip = await Trip.findById(world.trip._id).lean();
    expect(trip.status).toBe(TRIP_STATUS.EMERGENCY);
    expect(trip.timeline.some((t) => t.type === 'EMERGENCY_RAISED')).toBe(true);
  });

  it('can be raised without a trip, from the depot', async () => {
    const { emergency } = await raiseEmergency(
      ctx,
      { type: EMERGENCY_TYPE.VEHICLE, location: { lat: 18.4088, lng: 76.5604 } },
      { req: crewReq },
    );

    expect(emergency.status).toBe(INCIDENT_STATUS.OPEN);
    expect(emergency.tripId).toBeNull();
    expect(emergency.studentsOnboard).toBe(0);
  });

  it('refuses one with no location — the school needs somewhere to go', async () => {
    await expect(
      raiseEmergency(ctx, { type: EMERGENCY_TYPE.MEDICAL }, { req: crewReq }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('writes an audit record', async () => {
    await raise();

    const entries = await models.AuditLog.find({ action: 'EMERGENCY_TRIGGERED' });
    expect(entries).toHaveLength(1);
    expect(entries[0].context.studentsOnboard).toBe(1);
  });
});

describe('handling one', () => {
  it('acknowledges, so the crew knows the school has seen it', async () => {
    const { emergency } = await raise();
    const result = await acknowledge(ctx, emergency.publicId, { req: adminReq });

    expect(result.status).toBe(INCIDENT_STATUS.ACKNOWLEDGED);
    expect(result.acknowledgedAt).toBeTruthy();
    expect(String(result.acknowledgedBy)).toBe(String(fx.adminA._id));
  });

  it('refuses to acknowledge the same one twice', async () => {
    const { emergency } = await raise();
    await acknowledge(ctx, emergency.publicId, { req: adminReq });

    await expect(acknowledge(ctx, emergency.publicId, { req: adminReq })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('appends updates without replacing what came before', async () => {
    const { emergency } = await raise();

    await addUpdate(ctx, emergency.publicId, 'Ambulance called.', { req: adminReq });
    const result = await addUpdate(ctx, emergency.publicId, 'Parent contacted.', { req: adminReq });

    expect(result.updates).toHaveLength(2);
    expect(result.updates[0].note).toBe('Ambulance called.');
    expect(result.updates[1].byName).toBe('Priya Kulkarni');
  });

  /** An emergency closed with no account of how is one that was dismissed. */
  it('refuses to resolve without a note', async () => {
    const { emergency } = await raise();

    await expect(
      resolveEmergency(ctx, emergency.publicId, { note: '   ', req: adminReq }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('resolves with a note, and keeps it', async () => {
    const { emergency } = await raise();

    const result = await resolveEmergency(ctx, emergency.publicId, {
      note: 'Child felt unwell; parent collected them at Latur Market.',
      req: adminReq,
    });

    expect(result.status).toBe(INCIDENT_STATUS.RESOLVED);
    expect(result.resolutionNote).toMatch(/parent collected/);
    expect(String(result.resolvedBy)).toBe(String(fx.adminA._id));
  });

  it('returns the trip to in-transit once resolved', async () => {
    const { emergency } = await raise();
    expect((await Trip.findById(world.trip._id).lean()).status).toBe(TRIP_STATUS.EMERGENCY);

    await resolveEmergency(ctx, emergency.publicId, { note: 'Resolved at the roadside.', req: adminReq });

    const trip = await Trip.findById(world.trip._id).lean();
    expect(trip.status).toBe(TRIP_STATUS.IN_TRANSIT);
    expect(trip.timeline.some((t) => t.type === 'EMERGENCY_RESOLVED')).toBe(true);
  });

  it('refuses to resolve the same one twice', async () => {
    const { emergency } = await raise();
    await resolveEmergency(ctx, emergency.publicId, { note: 'Done.', req: adminReq });

    await expect(
      resolveEmergency(ctx, emergency.publicId, { note: 'Done again.', req: adminReq }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

/** docs/SECURITY.md: emergency records are retained and not casually deleted. */
describe('retention', () => {
  it('refuses to delete one', async () => {
    await raise();

    await expect(EmergencyEvent.deleteMany({ schoolId: fx.schoolA._id })).rejects.toThrow(
      /retained permanently/i,
    );
  });

  it('keeps a resolved one in the record', async () => {
    const { emergency } = await raise();
    await resolveEmergency(ctx, emergency.publicId, { note: 'Resolved.', req: adminReq });

    expect(await EmergencyEvent.countDocuments({ schoolId: fx.schoolA._id })).toBe(1);

    const listed = await listEmergencies(ctx);
    expect(listed).toHaveLength(1);
    expect(listed[0].status).toBe(INCIDENT_STATUS.RESOLVED);
  });
});

describe('reading', () => {
  it('lists only the open ones separately', async () => {
    const first = await raise();
    const second = await raise({ type: EMERGENCY_TYPE.VEHICLE });

    await resolveEmergency(ctx, first.emergency.publicId, { note: 'Handled.', req: adminReq });

    const open = await openEmergencies(ctx);
    expect(open).toHaveLength(1);
    expect(open[0].publicId).toBe(second.emergency.publicId);
  });

  it('returns the children who were aboard', async () => {
    const { emergency } = await raise();
    const detail = await getEmergency(ctx, emergency.publicId);

    expect(detail.studentIds).toHaveLength(1);
    expect(detail.studentIds[0].firstName).toBe('Aarav');
  });
});

describe('tenant isolation', () => {
  it('does not show another school’s emergencies', async () => {
    await raise();
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    expect(await listEmergencies(otherCtx)).toHaveLength(0);
  });

  it('cannot resolve another school’s emergency', async () => {
    const { emergency } = await raise();
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    await expect(
      resolveEmergency(otherCtx, emergency.publicId, { note: 'Not mine.', req: adminReq }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
