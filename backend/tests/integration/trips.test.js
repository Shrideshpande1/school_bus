/**
 * Trips, boarding and reconciliation.
 *
 * These cover the behaviour that keeps a child from being left on a bus. If
 * only one test file in this repo should never be allowed to fail, it is this
 * one.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, models } from '../helpers/fixtures.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import {
  createTrip,
  startTrip,
  submitChecklist,
  completeTrip,
  reconcile,
  changeStatus,
  getTrip,
  crewTripsToday,
} from '../../src/services/tripService.js';
import {
  markBoarded,
  markOffboarded,
  markAbsent,
  syncOfflineEvents,
  tripEvents,
} from '../../src/services/attendanceService.js';
import { Trip } from '../../src/models/Trip.js';
import { TripStudent } from '../../src/models/TripStudent.js';
import { AttendanceEvent } from '../../src/models/AttendanceEvent.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { School } from '../../src/models/School.js';
import {
  TRIP_STATUS,
  TRIP_TYPE,
  MANIFEST_STATUS,
  BUS_STATUS,
  CHECKLIST_ITEMS,
  BUS_OWNERSHIP,
} from '../../src/constants/domain.js';

let fx;
let ctx;
let world;
let req;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  req = { user: { id: String(fx.caretakerA._id), fullName: 'Sneha Jadhav', role: 'CARETAKER' } };
  world = await buildWorld(fx.schoolA._id);
});

let counter = 0;

/** A route, a bus and three students assigned to it. */
async function buildWorld(schoolId) {
  const n = (counter += 1);

  const schoolClass = await SchoolClass.create({ schoolId, name: '5', level: 5, sections: [{ name: 'A' }] });
  const route = await Route.create({ schoolId, name: `Route ${n}`, code: `R${n}` });

  const stops = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Latur Market', sequence: 1, location: { type: 'Point', coordinates: [76.5604, 18.4088] } },
    { schoolId, routeId: route._id, name: 'School Gate', sequence: 2, isSchool: true, location: { type: 'Point', coordinates: [76.5804, 18.4288] } },
  ]);

  /*
   * The bus comes crewed. A trip is refused without a driver — and without a
   * caretaker on a vehicle that carries one — because a trip naming nobody is
   * matched to nobody by `crewTripsToday` and so can never be worked.
   */
  const driver = await Driver.create({
    schoolId,
    firstName: 'Rahul',
    lastName: 'Patil',
    phone: `+91 91000 ${10000 + n}`,
  });

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
    phone: `+91 91000 ${20000 + n}`,
  });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `BUS-${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-TR-${1000 + n}`,
    chassisNumber: `TRIPCHASSIS-${n}`,
    capacity: 40,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  const students = await Student.create(
    ['Aarav', 'Anaya', 'Ishaan'].map((firstName, i) => ({
      schoolId,
      admissionNumber: `TRIP-${n}-${i}`,
      firstName,
      lastName: 'Deshpande',
      classId: schoolClass._id,
    })),
  );

  const localCtx = { schoolId: String(schoolId) };
  for (const student of students) {
    await assignStudent(localCtx, {
      studentId: student._id,
      busId: bus._id,
      routeId: route._id,
      pickupStopId: stops[0]._id,
      dropStopId: stops[0]._id,
    });
  }

  return { schoolClass, route, stops, bus, students, driver, caretaker };
}

const newTrip = (overrides = {}) =>
  createTrip(ctx, {
    busId: world.bus._id,
    routeId: world.route._id,
    tripType: TRIP_TYPE.MORNING,
    ...overrides,
  });

const passingChecklist = () => CHECKLIST_ITEMS.map((item) => ({ item, ok: true }));

/** Create a trip, pass the checklist, start it. */
async function runningTrip() {
  const { trip } = await newTrip();
  await submitChecklist(ctx, trip._id, passingChecklist(), { req });
  await startTrip(ctx, trip._id, { location: { lat: 18.4088, lng: 76.5604 }, req });
  return trip;
}

const boardingPayload = (student, suffix) => ({
  studentId: student._id,
  clientEventId: `evt-${student.admissionNumber}-${suffix}`,
  location: { lat: 18.4088, lng: 76.5604 },
});

/* -------------------------------------------------------------------------- */

describe('creating a trip', () => {
  it('freezes the manifest from the assignments in force', async () => {
    const { trip, manifestSize } = await newTrip();

    expect(manifestSize).toBe(3);
    expect(trip.status).toBe(TRIP_STATUS.SCHEDULED);
    expect(trip.publicId).toMatch(/^TRIP-\d{8}-\d{4}$/);

    const manifest = await TripStudent.find({ tripId: trip._id }).lean();
    expect(manifest).toHaveLength(3);
    expect(manifest.every((m) => m.status === MANIFEST_STATUS.EXPECTED)).toBe(true);
    // Denormalised so the crew app renders instantly and works offline.
    expect(manifest[0].studentName).toBeTruthy();
  });

  /**
   * The manifest is a snapshot. A reassignment later today must not rewrite
   * who was expected on this morning's run.
   */
  it('does not change when a student is reassigned afterwards', async () => {
    const { trip } = await newTrip();

    const otherBus = await Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: 'BUS-OTHER',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-ZZ-7777',
      chassisNumber: 'OTHERCHASSIS-1',
      capacity: 40,
    });

    await assignStudent(ctx, {
      studentId: world.students[0]._id,
      busId: otherBus._id,
      routeId: world.route._id,
      pickupStopId: world.stops[0]._id,
      dropStopId: world.stops[0]._id,
    });

    expect(await TripStudent.countDocuments({ tripId: trip._id })).toBe(3);
  });

  it('refuses a second trip of the same type for the same bus and day', async () => {
    await newTrip();
    await expect(newTrip()).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('allows a morning and an afternoon trip on the same day', async () => {
    await newTrip({ tripType: TRIP_TYPE.MORNING });
    await expect(newTrip({ tripType: TRIP_TYPE.AFTERNOON })).resolves.toBeTruthy();
  });

  it('refuses a bus that is broken down', async () => {
    await Bus.updateOne({ _id: world.bus._id }, { $set: { status: BUS_STATUS.BREAKDOWN } });
    await expect(newTrip()).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('the vehicle checklist', () => {
  it('blocks the trip from starting until it is done', async () => {
    const { trip } = await newTrip();

    await expect(startTrip(ctx, trip._id, { req })).rejects.toMatchObject({
      code: 'CHECKLIST_INCOMPLETE',
    });
  });

  it('refuses a partially answered checklist', async () => {
    const { trip } = await newTrip();
    const partial = passingChecklist().slice(0, 3);

    await expect(submitChecklist(ctx, trip._id, partial, { req })).rejects.toMatchObject({
      code: 'CHECKLIST_INCOMPLETE',
    });
  });

  it('requires a note against each failed item', async () => {
    const { trip } = await newTrip();
    const withFailure = passingChecklist().map((i) =>
      i.item === 'BRAKES' ? { ...i, ok: false } : i,
    );

    await expect(submitChecklist(ctx, trip._id, withFailure, { req })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('marks the trip ready when everything passes', async () => {
    const { trip } = await newTrip();
    const result = await submitChecklist(ctx, trip._id, passingChecklist(), { req });

    expect(result.trip.status).toBe(TRIP_STATUS.TRIP_READY);
    expect(result.failedItems).toHaveLength(0);
  });

  /**
   * A failed item is the school's judgement to make, not software's — but it is
   * recorded prominently and the trip does not become "ready".
   */
  it('records a failure with its note and does not mark the trip ready', async () => {
    const { trip } = await newTrip();
    const withFailure = passingChecklist().map((i) =>
      i.item === 'FIRST_AID_KIT' ? { ...i, ok: false, note: 'Kit missing, replacement ordered' } : i,
    );

    const result = await submitChecklist(ctx, trip._id, withFailure, { req });

    expect(result.failedItems).toHaveLength(1);
    expect(result.trip.status).toBe(TRIP_STATUS.SCHEDULED);
    expect(result.trip.timeline.some((t) => /FIRST_AID_KIT/.test(t.message))).toBe(true);
  });
});

describe('the trip state machine', () => {
  it('starts a trip and puts the bus in transit', async () => {
    const trip = await runningTrip();

    const stored = await Trip.findById(trip._id).lean();
    expect(stored.status).toBe(TRIP_STATUS.IN_TRANSIT);
    expect(stored.startedAt).toBeTruthy();
    expect(stored.startLocation.coordinates).toEqual([76.5604, 18.4088]);

    const bus = await Bus.findById(world.bus._id).lean();
    expect(bus.status).toBe(BUS_STATUS.IN_TRANSIT);
  });

  it('refuses to start a trip twice', async () => {
    const trip = await runningTrip();

    await expect(startTrip(ctx, trip._id, { req })).rejects.toMatchObject({
      code: 'TRIP_ALREADY_STARTED',
    });
  });

  /** The regression that matters: a finished trip cannot be resurrected. */
  it('refuses to restart a completed trip', async () => {
    const trip = await runningTrip();
    for (const student of world.students) {
      await markAbsent(ctx, { tripId: trip._id, ...boardingPayload(student, 'abs') }, { req });
    }
    await completeTrip(ctx, trip._id, { req });

    await expect(startTrip(ctx, trip._id, { req })).rejects.toMatchObject({
      code: 'INVALID_TRIP_TRANSITION',
    });
  });

  it('allows an exception state and a recovery back to in transit', async () => {
    const trip = await runningTrip();

    await changeStatus(ctx, trip._id, TRIP_STATUS.BREAKDOWN, { reason: 'Engine failure', req });
    expect((await Trip.findById(trip._id).lean()).status).toBe(TRIP_STATUS.BREAKDOWN);

    await changeStatus(ctx, trip._id, TRIP_STATUS.IN_TRANSIT, { reason: 'Repaired', req });
    expect((await Trip.findById(trip._id).lean()).status).toBe(TRIP_STATUS.IN_TRANSIT);
  });

  it('refuses a transition that is not on the table', async () => {
    const { trip } = await newTrip();

    await expect(
      changeStatus(ctx, trip._id, TRIP_STATUS.COMPLETED, { req }),
    ).rejects.toMatchObject({ code: 'INVALID_TRIP_TRANSITION' });
  });
});

describe('boarding', () => {
  it('records an immutable event and updates the manifest', async () => {
    const trip = await runningTrip();
    const { event, duplicate } = await markBoarded(
      ctx,
      { tripId: trip._id, ...boardingPayload(world.students[0], 'a') },
      { req },
    );

    expect(duplicate).toBe(false);
    expect(event.eventType).toBe('ONBOARD');
    expect(event.recordedAt).toBeTruthy();

    const row = await TripStudent.findOne({ tripId: trip._id, studentId: world.students[0]._id }).lean();
    expect(row.status).toBe(MANIFEST_STATUS.ONBOARD);
    expect(row.boardedAt).toBeTruthy();
  });

  it('adds a line to the trip timeline', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'a') }, { req });

    const stored = await Trip.findById(trip._id).lean();
    expect(stored.timeline.some((t) => t.type === 'ONBOARD' && /Aarav/.test(t.message))).toBe(true);
  });

  /**
   * The idempotency guarantee. A caretaker on a bumping bus taps three times;
   * the manifest must show one boarding, not three.
   */
  it('collapses a repeated tap into exactly one event', async () => {
    const trip = await runningTrip();
    const payload = { tripId: trip._id, ...boardingPayload(world.students[0], 'triple') };

    const first = await markBoarded(ctx, payload, { req });
    const second = await markBoarded(ctx, payload, { req });
    const third = await markBoarded(ctx, payload, { req });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(third.duplicate).toBe(true);
    expect(String(second.event._id)).toBe(String(first.event._id));

    expect(await AttendanceEvent.countDocuments({ tripId: trip._id })).toBe(1);
  });

  /** Concurrent retries must not both insert. The unique index is what holds. */
  it('collapses concurrent duplicate submissions', async () => {
    const trip = await runningTrip();
    const payload = { tripId: trip._id, ...boardingPayload(world.students[0], 'race') };

    const results = await Promise.all([
      markBoarded(ctx, payload, { req }),
      markBoarded(ctx, payload, { req }),
      markBoarded(ctx, payload, { req }),
    ]);

    expect(await AttendanceEvent.countDocuments({ tripId: trip._id })).toBe(1);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  });

  it('refuses boarding a student twice without an offboard in between', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'a') }, { req });

    await expect(
      markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'b') }, { req }),
    ).rejects.toMatchObject({ code: 'STUDENT_ALREADY_ONBOARD' });
  });

  it('refuses a student who is not on the manifest', async () => {
    const trip = await runningTrip();
    const outsider = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'OUTSIDER-1',
      firstName: 'Not',
      lastName: 'Travelling',
      classId: world.schoolClass._id,
    });

    await expect(
      markBoarded(ctx, { tripId: trip._id, ...boardingPayload(outsider, 'x') }, { req }),
    ).rejects.toMatchObject({ code: 'STUDENT_NOT_ASSIGNED' });
  });

  it('refuses attendance on a trip that has not started', async () => {
    const { trip } = await newTrip();

    await expect(
      markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'a') }, { req }),
    ).rejects.toMatchObject({ code: 'TRIP_NOT_ACTIVE' });
  });

  it('requires a location for a boarding event', async () => {
    const trip = await runningTrip();

    await expect(
      markBoarded(
        ctx,
        { tripId: trip._id, studentId: world.students[0]._id, clientEventId: 'no-location-1' },
        { req },
      ),
    ).rejects.toThrow(/where it happened/i);
  });
});

describe('offboarding and absence', () => {
  it('drops a student off after boarding', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });
    await markOffboarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'off') }, { req });

    const row = await TripStudent.findOne({ tripId: trip._id, studentId: world.students[0]._id }).lean();
    expect(row.status).toBe(MANIFEST_STATUS.OFFBOARD);
    expect(row.offboardedAt).toBeTruthy();
  });

  it('refuses to drop off a student who never boarded', async () => {
    const trip = await runningTrip();

    await expect(
      markOffboarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'off') }, { req }),
    ).rejects.toMatchObject({ code: 'STUDENT_NOT_ONBOARD' });
  });

  it('marks a student absent without needing a location', async () => {
    const trip = await runningTrip();

    const { event } = await markAbsent(
      ctx,
      {
        tripId: trip._id,
        studentId: world.students[0]._id,
        clientEventId: 'absent-1',
        reason: 'Not at the stop',
      },
      { req },
    );

    expect(event.eventType).toBe('ABSENT');
    const row = await TripStudent.findOne({ tripId: trip._id, studentId: world.students[0]._id }).lean();
    expect(row.status).toBe(MANIFEST_STATUS.ABSENT);
  });

  it('refuses to mark a boarded student absent', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(
      markAbsent(
        ctx,
        { tripId: trip._id, studentId: world.students[0]._id, clientEventId: 'absent-after' },
        { req },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

/** docs/WORKFLOWS.md §6 — the check that keeps a child from being left on a bus. */
describe('end-of-trip reconciliation', () => {
  it('reports expected, boarded, offboarded and absent', async () => {
    const trip = await runningTrip();

    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });
    await markOffboarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'off') }, { req });
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[1], 'on') }, { req });
    await markAbsent(
      ctx,
      { tripId: trip._id, studentId: world.students[2]._id, clientEventId: 'rec-absent' },
      { req },
    );

    const result = await reconcile(ctx, trip._id);

    expect(result.expected).toBe(3);
    expect(result.offboarded).toBe(1);
    expect(result.boarded).toBe(1);
    expect(result.absent).toBe(1);
    expect(result.canComplete).toBe(false);
    expect(result.unaccounted).toHaveLength(1);
    expect(result.unaccounted[0].name).toMatch(/Anaya/);
  });

  it('blocks completion while a student is still on board', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(completeTrip(ctx, trip._id, { req })).rejects.toMatchObject({
      code: 'RECONCILIATION_INCOMPLETE',
    });

    // And the trip is genuinely still running, not half-completed.
    expect((await Trip.findById(trip._id).lean()).status).toBe(TRIP_STATUS.IN_TRANSIT);
  });

  it('names the unaccounted students in the error', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(completeTrip(ctx, trip._id, { req })).rejects.toMatchObject({
      details: { stillOnboard: [expect.objectContaining({ name: expect.stringMatching(/Aarav/) })] },
    });
  });

  it('completes cleanly when everyone is accounted for', async () => {
    const trip = await runningTrip();

    for (const student of world.students) {
      await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(student, 'on') }, { req });
      await markOffboarded(ctx, { tripId: trip._id, ...boardingPayload(student, 'off') }, { req });
    }

    const { reconciliation } = await completeTrip(ctx, trip._id, { req });

    expect(reconciliation.completedCleanly).toBe(true);
    expect(reconciliation.offboarded).toBe(3);
    expect(reconciliation.unaccountedStudentIds).toHaveLength(0);
    expect((await Bus.findById(world.bus._id).lean()).status).toBe(BUS_STATUS.AVAILABLE);
  });

  it('requires a reason for an override', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(
      completeTrip(ctx, trip._id, { override: true, req }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('records an override permanently, with who and why', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    const adminReq = { user: { id: String(fx.adminA._id), fullName: 'Priya Kulkarni', role: 'SCHOOL_ADMIN' } };
    const { reconciliation } = await completeTrip(ctx, trip._id, {
      override: true,
      overrideReason: 'Child collected by parent at the stop; caretaker forgot to mark it.',
      req: adminReq,
    });

    expect(reconciliation.completedCleanly).toBe(false);
    expect(reconciliation.unaccountedStudentIds).toHaveLength(1);
    expect(reconciliation.overrideReason).toMatch(/collected by parent/);
    expect(String(reconciliation.overriddenBy)).toBe(String(fx.adminA._id));

    const stored = await Trip.findById(trip._id).lean();
    expect(stored.timeline.some((t) => t.type === 'TRIP_COMPLETED_WITH_OVERRIDE')).toBe(true);

    const audit = await models.AuditLog.find({ action: 'TRIP_RECONCILIATION_OVERRIDDEN' });
    expect(audit).toHaveLength(1);
  });
});

describe('offline synchronisation', () => {
  it('records a queued batch and reports each event', async () => {
    const trip = await runningTrip();

    const { results, summary } = await syncOfflineEvents(
      ctx,
      world.students.map((s, i) => ({
        tripId: trip._id,
        studentId: s._id,
        eventType: 'ONBOARD',
        clientEventId: `offline-${i}`,
        location: { lat: 18.4088, lng: 76.5604 },
        occurredAt: new Date(Date.now() - 600_000).toISOString(),
      })),
      { req },
    );

    expect(results).toHaveLength(3);
    expect(summary.recorded).toBe(3);
    expect(await TripStudent.countDocuments({ tripId: trip._id, status: MANIFEST_STATUS.ONBOARD })).toBe(3);
  });

  it('keeps the device timestamp and the server receipt time apart', async () => {
    const trip = await runningTrip();
    const happenedAt = new Date(Date.now() - 900_000);

    await syncOfflineEvents(
      ctx,
      [
        {
          tripId: trip._id,
          studentId: world.students[0]._id,
          eventType: 'ONBOARD',
          clientEventId: 'offline-timing',
          location: { lat: 18.4088, lng: 76.5604 },
          occurredAt: happenedAt.toISOString(),
        },
      ],
      { req },
    );

    const [event] = await tripEvents(ctx, trip._id);
    expect(new Date(event.occurredAt).getTime()).toBe(happenedAt.getTime());
    expect(new Date(event.recordedAt).getTime()).toBeGreaterThan(happenedAt.getTime());
    expect(event.syncedOffline).toBe(true);
  });

  /** Resending is correct behaviour for a device that lost its answer. */
  it('reports a resent batch as duplicate, not as an error', async () => {
    const trip = await runningTrip();
    const batch = [
      {
        tripId: trip._id,
        studentId: world.students[0]._id,
        eventType: 'ONBOARD',
        clientEventId: 'offline-resend',
        location: { lat: 18.4088, lng: 76.5604 },
      },
    ];

    await syncOfflineEvents(ctx, batch, { req });
    const { summary } = await syncOfflineEvents(ctx, batch, { req });

    expect(summary.duplicate).toBe(1);
    expect(await AttendanceEvent.countDocuments({ tripId: trip._id })).toBe(1);
  });

  /** One bad event must not discard the good ones queued alongside it. */
  it('records the valid events in a batch and reports only the bad one', async () => {
    const trip = await runningTrip();

    const { results, summary } = await syncOfflineEvents(
      ctx,
      [
        {
          tripId: trip._id,
          studentId: world.students[0]._id,
          eventType: 'ONBOARD',
          clientEventId: 'mixed-good-1',
          location: { lat: 18.4088, lng: 76.5604 },
        },
        {
          tripId: trip._id,
          // Never boarded, so this cannot be an offboard.
          studentId: world.students[1]._id,
          eventType: 'OFFBOARD',
          clientEventId: 'mixed-bad-1',
          location: { lat: 18.4088, lng: 76.5604 },
        },
        {
          tripId: trip._id,
          studentId: world.students[2]._id,
          eventType: 'ONBOARD',
          clientEventId: 'mixed-good-2',
          location: { lat: 18.4088, lng: 76.5604 },
        },
      ],
      { req },
    );

    expect(summary.recorded).toBe(2);
    expect(summary.rejected).toBe(1);
    expect(results.find((r) => r.clientEventId === 'mixed-bad-1').code).toBe('STUDENT_NOT_ONBOARD');
  });
});

describe('immutability', () => {
  it('refuses to update an attendance event', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(
      AttendanceEvent.updateOne({ tripId: trip._id }, { $set: { eventType: 'ABSENT' } }),
    ).rejects.toThrow(/immutable/i);
  });

  it('refuses to delete an attendance event', async () => {
    const trip = await runningTrip();
    await markBoarded(ctx, { tripId: trip._id, ...boardingPayload(world.students[0], 'on') }, { req });

    await expect(AttendanceEvent.deleteMany({ tripId: trip._id })).rejects.toThrow(/immutable/i);
  });
});

describe('tenant isolation', () => {
  it('cannot read another school’s trip', async () => {
    const trip = await runningTrip();
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    await expect(getTrip(otherCtx, trip._id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('cannot record attendance on another school’s trip', async () => {
    const trip = await runningTrip();
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    await expect(
      markBoarded(otherCtx, { tripId: trip._id, ...boardingPayload(world.students[0], 'x') }, { req }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('shows a crew member only their own school’s trips', async () => {
    await runningTrip();
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    expect(await crewTripsToday(ctx)).toHaveLength(1);
    expect(await crewTripsToday(otherCtx)).toHaveLength(0);
  });
});

describe('school settings', () => {
  it('allows starting without a checklist when the school does not require one', async () => {
    await School.updateOne(
      { _id: fx.schoolA._id },
      { $set: { 'settings.requireVehicleChecklist': false } },
    );

    const { trip } = await newTrip();
    await changeStatus(ctx, trip._id, TRIP_STATUS.TRIP_READY, { req });

    await expect(startTrip(ctx, trip._id, { req })).resolves.toBeTruthy();
  });
});
