/**
 * Transport assignments.
 *
 * These cover the rules that make the transport history trustworthy:
 * effective-dating instead of overwriting, capacity enforcement, and temporary
 * reassignment that leaves the permanent record alone.
 *
 * Getting any of these wrong is the kind of bug a school only discovers when it
 * is asked, weeks later, which bus a child was on.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
} from '../helpers/fixtures.js';
import {
  assignStudent,
  endAssignment,
  capacityFor,
  currentAssignmentFor,
  effectiveAssignmentsFor,
  assignmentHistoryFor,
  studentsOnBus,
  transferBusTemporarily,
} from '../../src/services/transportAssignmentService.js';
import { Bus } from '../../src/models/Bus.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { TransportAssignment } from '../../src/models/TransportAssignment.js';
import { ASSIGNMENT_KIND, ASSIGNMENT_STATUS, BUS_OWNERSHIP } from '../../src/constants/domain.js';

let fx;
let ctx;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildTransportWorld(fx.schoolA._id);
});

/**
 * A route with three stops, two buses and a handful of students.
 *
 * Registration and chassis numbers are unique per call: a chassis is unique
 * platform-wide by design, because one vehicle cannot be in two schools, so
 * building a second school's fleet needs its own.
 */
let worldCounter = 0;

async function buildTransportWorld(schoolId, { capacity = 3 } = {}) {
  const n = (worldCounter += 1);
  const schoolClass = await SchoolClass.create({
    schoolId,
    name: '5',
    level: 5,
    sections: [{ name: 'A' }],
  });

  const route = await Route.create({ schoolId, name: 'Route West 01', code: 'RW01' });
  const otherRoute = await Route.create({ schoolId, name: 'Route East 02', code: 'RE02' });

  // Coordinates around Latur, Maharashtra — the brief's example region.
  const stops = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Latur Market', sequence: 1, location: { type: 'Point', coordinates: [76.5604, 18.4088] } },
    { schoolId, routeId: route._id, name: 'Barshi Road', sequence: 2, location: { type: 'Point', coordinates: [76.5704, 18.4188] } },
    { schoolId, routeId: route._id, name: 'School Gate', sequence: 3, isSchool: true, location: { type: 'Point', coordinates: [76.5804, 18.4288] } },
  ]);

  const otherStop = await RouteStop.create({
    schoolId,
    routeId: otherRoute._id,
    name: 'Ausa Road',
    sequence: 1,
    location: { type: 'Point', coordinates: [76.5904, 18.4388] },
  });

  const [busA, busB] = await Bus.create([
    {
      schoolId,
      fleetNumber: 'BUS-01',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: `MH-24-AB-${1000 + n}`,
      chassisNumber: `CHASSIS-${String(n).padStart(7, '0')}-A`,
      capacity,
    },
    {
      schoolId,
      fleetNumber: 'BUS-02',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: `MH-24-CD-${1000 + n}`,
      chassisNumber: `CHASSIS-${String(n).padStart(7, '0')}-B`,
      capacity: 10,
    },
  ]);

  const students = await Student.create(
    ['Aarav', 'Anaya', 'Ishaan', 'Diya', 'Vihaan'].map((firstName, i) => ({
      schoolId,
      admissionNumber: `ADM-${1000 + i}`,
      firstName,
      lastName: 'Deshpande',
      classId: schoolClass._id,
      sectionId: schoolClass.sections[0]._id,
    })),
  );

  return { schoolClass, route, otherRoute, stops, otherStop, busA, busB, students };
}

const baseAssignment = (overrides = {}) => ({
  studentId: world.students[0]._id,
  busId: world.busA._id,
  routeId: world.route._id,
  pickupStopId: world.stops[0]._id,
  dropStopId: world.stops[0]._id,
  ...overrides,
});

describe('assigning a student', () => {
  it('creates an active permanent assignment', async () => {
    const { assignment } = await assignStudent(ctx, baseAssignment());

    expect(assignment.kind).toBe(ASSIGNMENT_KIND.PERMANENT);
    expect(assignment.status).toBe(ASSIGNMENT_STATUS.ACTIVE);
    expect(assignment.effectiveTo).toBeNull();
    expect(assignment.publicId).toMatch(/^ASG-/);
  });

  it('refuses a stop that is not on the chosen route', async () => {
    await expect(
      assignStudent(ctx, baseAssignment({ pickupStopId: world.otherStop._id })),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses a student who has left the school', async () => {
    await Student.updateOne({ _id: world.students[0]._id }, { $set: { isActive: false } });

    await expect(assignStudent(ctx, baseAssignment())).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('requires at least one of the morning or afternoon trip', async () => {
    await expect(
      assignStudent(ctx, baseAssignment({ morningTrip: false, afternoonTrip: false })),
    ).rejects.toThrow(/morning or afternoon/i);
  });
});

/**
 * The core of ADR-005. A child changing buses must not erase where they were
 * before.
 */
describe('changing a student’s bus', () => {
  it('closes the old assignment instead of overwriting it', async () => {
    const first = await assignStudent(ctx, baseAssignment());
    const second = await assignStudent(ctx, baseAssignment({ busId: world.busB._id }));

    const history = await assignmentHistoryFor(ctx, world.students[0]._id);
    expect(history).toHaveLength(2);

    const old = history.find((a) => String(a._id) === String(first.assignment._id));
    expect(old.effectiveTo).not.toBeNull();
    expect(old.status).toBe(ASSIGNMENT_STATUS.ENDED);

    expect(String(second.assignment.busId)).toBe(String(world.busB._id));
    expect(second.assignment.effectiveTo).toBeNull();
  });

  it('leaves exactly one assignment in force', async () => {
    await assignStudent(ctx, baseAssignment());
    await assignStudent(ctx, baseAssignment({ busId: world.busB._id }));

    const current = await effectiveAssignmentsFor(ctx, world.students[0]._id);
    expect(current).toHaveLength(1);
    expect(String(current[0].busId)).toBe(String(world.busB._id));
  });

  it('keeps the earlier assignment answerable for a past date', async () => {
    const september = new Date('2026-09-01T00:00:00Z');
    const october = new Date('2026-10-01T00:00:00Z');

    await assignStudent(ctx, baseAssignment({ effectiveFrom: september }));
    await assignStudent(ctx, baseAssignment({ busId: world.busB._id, effectiveFrom: october }));

    const inSeptember = await currentAssignmentFor(ctx, world.students[0]._id, {
      at: new Date('2026-09-15T00:00:00Z'),
    });
    expect(String(inSeptember.busId)).toBe(String(world.busA._id));

    const inOctober = await currentAssignmentFor(ctx, world.students[0]._id, {
      at: new Date('2026-10-15T00:00:00Z'),
    });
    expect(String(inOctober.busId)).toBe(String(world.busB._id));
  });

  it('never deletes an assignment record', async () => {
    await assignStudent(ctx, baseAssignment());
    await assignStudent(ctx, baseAssignment({ busId: world.busB._id }));
    await assignStudent(ctx, baseAssignment({ busId: world.busA._id }));

    expect(await TransportAssignment.countDocuments({ studentId: world.students[0]._id })).toBe(3);
  });
});

describe('capacity', () => {
  it('reports seats taken and remaining', async () => {
    await assignStudent(ctx, baseAssignment({ studentId: world.students[0]._id }));
    await assignStudent(ctx, baseAssignment({ studentId: world.students[1]._id }));

    const capacity = await capacityFor(ctx, world.busA._id);
    expect(capacity).toMatchObject({ capacity: 3, assigned: 2, available: 1, isFull: false });
  });

  it('refuses the seat past capacity', async () => {
    for (let i = 0; i < 3; i += 1) {
      await assignStudent(ctx, baseAssignment({ studentId: world.students[i]._id }));
    }

    await expect(
      assignStudent(ctx, baseAssignment({ studentId: world.students[3]._id })),
    ).rejects.toMatchObject({ code: 'CAPACITY_EXCEEDED' });
  });

  it('allows an explicit, audited override', async () => {
    for (let i = 0; i < 3; i += 1) {
      await assignStudent(ctx, baseAssignment({ studentId: world.students[i]._id }));
    }

    const { assignment } = await assignStudent(
      ctx,
      baseAssignment({ studentId: world.students[3]._id, allowOverCapacity: true }),
    );

    expect(assignment).toBeTruthy();
    expect((await capacityFor(ctx, world.busA._id)).assigned).toBe(4);
  });

  /** An ended assignment frees its seat; a historical record must not block one. */
  it('frees the seat when an assignment ends', async () => {
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      results.push(await assignStudent(ctx, baseAssignment({ studentId: world.students[i]._id })));
    }

    await endAssignment(ctx, results[0].assignment._id, { reason: 'Left the school' });

    expect((await capacityFor(ctx, world.busA._id)).available).toBe(1);
    await expect(
      assignStudent(ctx, baseAssignment({ studentId: world.students[3]._id })),
    ).resolves.toBeTruthy();
  });
});

describe('the manifest', () => {
  it('lists the students currently on a bus', async () => {
    await assignStudent(ctx, baseAssignment({ studentId: world.students[0]._id }));
    await assignStudent(ctx, baseAssignment({ studentId: world.students[1]._id }));

    const manifest = await studentsOnBus(ctx, world.busA._id);
    expect(manifest).toHaveLength(2);
    expect(manifest[0].studentId.firstName).toBeTruthy();
    expect(manifest[0].pickupStopId.name).toBe('Latur Market');
  });

  /**
   * A child collected by a parent each afternoon must not appear on the
   * afternoon manifest — an unexpected name there is exactly what end-of-trip
   * reconciliation is meant to flag.
   */
  it('excludes a morning-only child from the afternoon manifest', async () => {
    await assignStudent(ctx, baseAssignment({ studentId: world.students[0]._id }));
    await assignStudent(
      ctx,
      baseAssignment({ studentId: world.students[1]._id, afternoonTrip: false }),
    );

    expect(await studentsOnBus(ctx, world.busA._id, { tripType: 'MORNING' })).toHaveLength(2);
    expect(await studentsOnBus(ctx, world.busA._id, { tripType: 'AFTERNOON' })).toHaveLength(1);
  });

  it('drops a student once their assignment has ended', async () => {
    const { assignment } = await assignStudent(ctx, baseAssignment());
    await endAssignment(ctx, assignment._id, { reason: 'Moved away' });

    expect(await studentsOnBus(ctx, world.busA._id)).toHaveLength(0);
  });

  /*
   * A day's manifest matches assignments by overlap, so a child corrected
   * twice in one morning matches every record from that morning. Returned
   * unfiltered those became several manifest rows for one child, and
   * `{tripId, studentId}` is unique — so the trip could not be created at all,
   * and the office was told only "E11000 duplicate key".
   */
  it('lists a child once even after being reassigned twice the same day', async () => {
    const studentId = world.students[0]._id;

    const first = await assignStudent(ctx, baseAssignment({ studentId }));
    await endAssignment(ctx, first.assignment._id, { reason: 'Wrong stop' });

    const second = await assignStudent(ctx, baseAssignment({ studentId }));
    await endAssignment(ctx, second.assignment._id, { reason: 'Wrong stop again' });

    await assignStudent(ctx, baseAssignment({ studentId }));

    const manifest = await studentsOnBus(ctx, world.busA._id, { onDay: new Date() });

    expect(manifest).toHaveLength(1);
    expect(String(manifest[0].studentId._id)).toBe(String(studentId));
  });

  /* The row kept is the one that governs today, not whichever sorted first. */
  it('keeps the latest assignment when a child has several on one day', async () => {
    const studentId = world.students[0]._id;

    const first = await assignStudent(
      ctx,
      baseAssignment({ studentId, pickupStopId: world.stops[0]._id }),
    );
    await endAssignment(ctx, first.assignment._id, { reason: 'Moved house' });

    await assignStudent(ctx, baseAssignment({ studentId, pickupStopId: world.stops[1]._id }));

    const manifest = await studentsOnBus(ctx, world.busA._id, { onDay: new Date() });

    expect(manifest).toHaveLength(1);
    expect(manifest[0].pickupStopId.name).toBe('Barshi Road');
  });
});

/** docs/WORKFLOWS.md §3 — breakdown and replacement bus. */
describe('temporary transfer after a breakdown', () => {
  beforeEach(async () => {
    for (let i = 0; i < 3; i += 1) {
      await assignStudent(ctx, baseAssignment({ studentId: world.students[i]._id }));
    }
  });

  it('moves every affected student to the replacement bus', async () => {
    const result = await transferBusTemporarily(ctx, {
      fromBusId: world.busA._id,
      toBusId: world.busB._id,
      reason: 'Engine failure on Barshi Road',
    });

    expect(result.affectedCount).toBe(3);
    expect(await studentsOnBus(ctx, world.busB._id)).toHaveLength(3);
  });

  /** The whole point of ADR-008. */
  it('leaves the permanent assignments untouched', async () => {
    await transferBusTemporarily(ctx, {
      fromBusId: world.busA._id,
      toBusId: world.busB._id,
      reason: 'Engine failure',
    });

    const permanent = await TransportAssignment.find({
      studentId: world.students[0]._id,
      kind: ASSIGNMENT_KIND.PERMANENT,
    }).lean();

    expect(permanent).toHaveLength(1);
    expect(String(permanent[0].busId)).toBe(String(world.busA._id));
    expect(permanent[0].effectiveTo).toBeNull();
    expect(permanent[0].status).toBe(ASSIGNMENT_STATUS.ACTIVE);
  });

  it('makes the temporary assignment the effective one', async () => {
    await transferBusTemporarily(ctx, {
      fromBusId: world.busA._id,
      toBusId: world.busB._id,
      reason: 'Engine failure',
    });

    const effective = await effectiveAssignmentsFor(ctx, world.students[0]._id);
    expect(effective[0].kind).toBe(ASSIGNMENT_KIND.TEMPORARY);
    expect(String(effective[0].busId)).toBe(String(world.busB._id));
  });

  it('records which assignment and incident it stands in for', async () => {
    const { transferred } = await transferBusTemporarily(ctx, {
      fromBusId: world.busA._id,
      toBusId: world.busB._id,
      reason: 'Engine failure',
    });

    expect(transferred[0].replacesAssignmentId).toBeTruthy();
    expect(transferred[0].notes).toMatch(/Engine failure/);
  });

  /** Half a bus-load transferred is worse than refusing and picking another bus. */
  it('refuses when the replacement cannot take everyone', async () => {
    const small = await Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: 'BUS-03',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-EF-9999',
      chassisNumber: 'CHASSIS-SMALL-0001',
      capacity: 2,
    });

    await expect(
      transferBusTemporarily(ctx, {
        fromBusId: world.busA._id,
        toBusId: small._id,
        reason: 'Engine failure',
      }),
    ).rejects.toMatchObject({ code: 'CAPACITY_EXCEEDED' });

    // Nothing moved.
    expect(await studentsOnBus(ctx, small._id)).toHaveLength(0);
  });

  it('refuses transferring a bus to itself', async () => {
    await expect(
      transferBusTemporarily(ctx, {
        fromBusId: world.busA._id,
        toBusId: world.busA._id,
        reason: 'Typo',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('tenant isolation', () => {
  it('cannot assign a student to another school’s bus', async () => {
    const otherWorld = await buildTransportWorld(fx.schoolB._id);

    await expect(
      assignStudent(ctx, baseAssignment({ busId: otherWorld.busA._id })),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('cannot assign another school’s student', async () => {
    const otherWorld = await buildTransportWorld(fx.schoolB._id);

    await expect(
      assignStudent(ctx, baseAssignment({ studentId: otherWorld.students[0]._id })),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('does not show another school’s assignments on a manifest', async () => {
    const otherWorld = await buildTransportWorld(fx.schoolB._id);
    const otherCtx = { schoolId: String(fx.schoolB._id) };

    await assignStudent(ctx, baseAssignment());
    await assignStudent(otherCtx, {
      studentId: otherWorld.students[0]._id,
      busId: otherWorld.busA._id,
      routeId: otherWorld.route._id,
      pickupStopId: otherWorld.stops[0]._id,
      dropStopId: otherWorld.stops[0]._id,
    });

    expect(await studentsOnBus(ctx, world.busA._id)).toHaveLength(1);
    expect(await studentsOnBus(ctx, otherWorld.busA._id)).toHaveLength(0);
  });
});
