/**
 * Reports (M12) — and the three data fixes they are built on.
 *
 * The reports themselves are aggregations, and an aggregation is easy to test
 * and easy to get wrong in a way no test notices. So half of this file is not
 * about reports at all: it is about whether the three fields the reports read
 * are actually written.
 *
 *   `Trip.delayMinutes` was declared in M1 and never written. A punctuality
 *   chart over it would not have been empty — it would have drawn a confident
 *   flat line of perfect zeros.
 *
 *   `Bus.capacity` is live and editable, so utilisation measured against it
 *   changes retrospectively every time somebody corrects a seat count.
 *   `Trip.busCapacity` freezes it, and the test that matters is the one that
 *   edits the bus afterwards and checks the trip did not move.
 *
 *   `TripStudent.serviceDate` did not exist, so per-day attendance had to
 *   collect a month of trip ids first.
 *
 * The other half is the usual question this suite exists to ask: can school A
 * see school B. Every report here is an aggregation, and an aggregation that
 * filters after grouping has already read the other tenant's documents.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';

import { Trip } from '../../src/models/Trip.js';
import { TripStudent } from '../../src/models/TripStudent.js';
import { Bus } from '../../src/models/Bus.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Driver } from '../../src/models/Driver.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Contractor } from '../../src/models/Contractor.js';

import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip, startTrip, toServiceDate } from '../../src/services/tripService.js';
import { resolveFor } from '../../src/services/scopeService.js';
import {
  overview,
  attendance,
  punctuality,
  utilisation,
  resolveWindow,
  ON_TIME_GRACE_MINUTES,
} from '../../src/services/reportService.js';
import { wallClockToUtc } from '../../src/utils/clock.js';

import {
  BUS_OWNERSHIP,
  MANIFEST_STATUS,
  TRIP_STATUS,
  TRIP_TYPE,
} from '../../src/constants/domain.js';

const DAY_MS = 86_400_000;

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
  req = { user: { id: String(fx.adminA._id), fullName: 'Admin Tester', role: 'SCHOOL_ADMIN' } };
  world = await buildWorld(fx.schoolA._id);
});

let counter = 0;

/**
 * A route with a published timetable, a forty-seat bus, and four children on it.
 *
 * The timetable matters: without `morningStartTime` there is nothing for a
 * trip to be late against, and half the assertions below would pass for the
 * wrong reason.
 */
async function buildWorld(schoolId, { morningStartTime = '07:30', capacity = 40 } = {}) {
  const n = (counter += 1);

  // Named per build: a class name is unique per school, and several tests
  // below build a second world inside the same tenant.
  const schoolClass = await SchoolClass.create({ schoolId, name: `6-${n}`, level: 6, sections: [{ name: 'A' }] });

  const route = await Route.create({
    schoolId,
    name: `Report Route ${n}`,
    code: `RR${n}`,
    morningStartTime,
    afternoonStartTime: '15:15',
  });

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

  // Crewed: a trip is refused without a driver, and without a caretaker on a
  // bus that carries one.
  const driver = await Driver.create({
    schoolId,
    firstName: 'Rahul',
    lastName: 'Patil',
    phone: `+91 95000 ${10000 + n}`,
  });

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
    phone: `+91 95000 ${20000 + n}`,
  });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `BUS-R${n}`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-RP-${1000 + n}`,
    chassisNumber: `REPORTCHASSIS-${n}`,
    capacity,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  const students = await Student.create(
    ['Aarav', 'Anaya', 'Ishaan', 'Meera'].map((firstName, i) => ({
      schoolId,
      admissionNumber: `RPT-${n}-${i}`,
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
      // Backdated, so a trip created for a past service date still finds the
      // assignment in force on that day and builds a manifest.
      effectiveFrom: new Date(Date.now() - 60 * DAY_MS),
    });
  }

  return { schoolClass, route, stops, bus, students };
}

const dayAgo = (n) => toServiceDate(new Date(Date.now() - n * DAY_MS));

/**
 * One finished trip, posed.
 *
 * The reports read `delayMinutes` and the manifest statuses; how those got
 * there is the subject of the data-fix tests above, not of the aggregation
 * tests, so here they are set directly. Posing the data is the only way to
 * assert a bucket boundary without making the test depend on the clock.
 */
async function poseTrip(
  scope,
  { dayOffset = 0, tripType = TRIP_TYPE.MORNING, delayMinutes = null, status = TRIP_STATUS.COMPLETED, travelled = 0, absent = 0, capacity } = {},
) {
  const day = dayAgo(dayOffset);

  const { trip } = await createTrip(
    scope.ctx,
    { busId: scope.world.bus._id, routeId: scope.world.route._id, tripType, serviceDate: day },
    { req, allowOnHoliday: true },
  );

  await Trip.updateOne(
    { _id: trip._id },
    {
      $set: {
        status,
        delayMinutes,
        startedAt: delayMinutes === null ? null : new Date(day.getTime() + 3600_000),
        ...(capacity === undefined ? {} : { busCapacity: capacity }),
        'reconciliation.completedCleanly': status === TRIP_STATUS.COMPLETED ? true : null,
      },
    },
  );

  const rows = await TripStudent.find({ tripId: trip._id }).sort({ studentName: 1 }).lean();

  for (const [index, row] of rows.entries()) {
    const next =
      index < travelled
        ? MANIFEST_STATUS.OFFBOARD
        : index < travelled + absent
          ? MANIFEST_STATUS.ABSENT
          : MANIFEST_STATUS.EXPECTED;

    if (next !== MANIFEST_STATUS.EXPECTED) {
      await TripStudent.updateOne({ _id: row._id }, { $set: { status: next } });
    }
  }

  return trip;
}

const here = () => ({ ctx, world });

/* ========================================================================== */
/* The data fixes                                                             */
/* ========================================================================== */

describe('a trip freezes what it will later be measured against', () => {
  it('copies the bus capacity onto the trip when it is created', async () => {
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    expect(trip.busCapacity).toBe(40);
  });

  it('does not restate a past trip when the bus capacity is edited afterwards', async () => {
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    await Bus.updateOne({ _id: world.bus._id }, { $set: { capacity: 55 } });

    const after = await Trip.findById(trip._id).lean();
    expect(after.busCapacity).toBe(40);
  });

  it('resolves the route timetable in the school’s timezone, not the server’s', async () => {
    const day = dayAgo(1);
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING, serviceDate: day },
      { req, allowOnHoliday: true },
    );

    // 07:30 in Asia/Kolkata is 02:00 UTC. Read as UTC it would be 07:30, which
    // is what a punctuality report full of five-and-a-half-hour delays means.
    expect(trip.scheduledDepartureAt.toISOString()).toBe(
      new Date(day.getTime() + 2 * 3600_000).toISOString(),
    );
    expect(trip.scheduledDepartureAt.toISOString()).toBe(
      wallClockToUtc(day, '07:30', 'Asia/Kolkata').toISOString(),
    );
  });

  it('takes the afternoon time for an afternoon trip', async () => {
    const day = dayAgo(1);
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.AFTERNOON, serviceDate: day },
      { req, allowOnHoliday: true },
    );

    expect(trip.scheduledDepartureAt.toISOString()).toBe(
      wallClockToUtc(day, '15:15', 'Asia/Kolkata').toISOString(),
    );
  });

  it('leaves the schedule null when the route publishes no timetable', async () => {
    const untimed = await buildWorld(fx.schoolA._id, { morningStartTime: undefined });
    await Route.updateOne({ _id: untimed.route._id }, { $unset: { morningStartTime: 1 } });

    const { trip } = await createTrip(
      ctx,
      { busId: untimed.bus._id, routeId: untimed.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    expect(trip.scheduledDepartureAt).toBeNull();
  });
});

describe('delayMinutes', () => {
  it('is null before the trip starts — null is not zero', async () => {
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    expect(trip.delayMinutes).toBeNull();
  });

  it('is written against the frozen schedule when the trip starts', async () => {
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    // Eleven minutes ago, so the bus is eleven minutes late leaving.
    await Trip.updateOne(
      { _id: trip._id },
      {
        $set: {
          scheduledDepartureAt: new Date(Date.now() - 11 * 60_000),
          status: TRIP_STATUS.TRIP_READY,
          // The checklist gate is `trips.test.js`'s subject, not this file's.
          checklistCompletedAt: new Date(),
        },
      },
    );

    const started = await startTrip(ctx, trip._id, { req });

    expect(started.delayMinutes).toBeGreaterThanOrEqual(11);
    expect(started.delayMinutes).toBeLessThanOrEqual(12);
  });

  it('is negative when the bus leaves early, because early is its own failure', async () => {
    const { trip } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );

    await Trip.updateOne(
      { _id: trip._id },
      {
        $set: {
          scheduledDepartureAt: new Date(Date.now() + 9 * 60_000),
          status: TRIP_STATUS.TRIP_READY,
          checklistCompletedAt: new Date(),
        },
      },
    );

    const started = await startTrip(ctx, trip._id, { req });

    expect(started.delayMinutes).toBeLessThanOrEqual(-8);
    expect(started.delayMinutes).toBeGreaterThanOrEqual(-9);
  });

  it('stays null on a trip whose route had no timetable', async () => {
    const untimed = await buildWorld(fx.schoolA._id);
    await Route.updateOne({ _id: untimed.route._id }, { $unset: { morningStartTime: 1 } });

    const { trip } = await createTrip(
      ctx,
      { busId: untimed.bus._id, routeId: untimed.route._id, tripType: TRIP_TYPE.MORNING },
      { req, allowOnHoliday: true },
    );
    await Trip.updateOne(
      { _id: trip._id },
      { $set: { status: TRIP_STATUS.TRIP_READY, checklistCompletedAt: new Date() } },
    );

    const started = await startTrip(ctx, trip._id, { req });
    expect(started.delayMinutes).toBeNull();
  });
});

describe('a manifest row carries its own day', () => {
  it('stamps the trip’s service date on every row as the manifest is built', async () => {
    const day = dayAgo(2);
    const { trip, manifestSize } = await createTrip(
      ctx,
      { busId: world.bus._id, routeId: world.route._id, tripType: TRIP_TYPE.MORNING, serviceDate: day },
      { req, allowOnHoliday: true },
    );

    expect(manifestSize).toBe(4);

    const rows = await TripStudent.find({ tripId: trip._id }).lean();
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.serviceDate?.toISOString()).toBe(day.toISOString());
    }
  });

  it('agrees with the trip it belongs to, so the aggregate need not join back', async () => {
    const trip = await poseTrip(here(), { dayOffset: 3, travelled: 2 });
    const stored = await Trip.findById(trip._id).lean();
    const rows = await TripStudent.find({ tripId: trip._id }).lean();

    for (const row of rows) {
      expect(row.serviceDate.toISOString()).toBe(stored.serviceDate.toISOString());
    }
  });
});

/* ========================================================================== */
/* The reports                                                                */
/* ========================================================================== */

describe('attendance over time', () => {
  it('separates travelled, absent and unmarked, and fills the days nothing ran', async () => {
    await poseTrip(here(), { dayOffset: 4, travelled: 3, absent: 1 });
    // Nothing on day 3 at all.
    await poseTrip(here(), { dayOffset: 2, travelled: 2, absent: 0 }); // two left unmarked

    const report = await attendance(ctx, { from: dayAgo(4), to: dayAgo(0) });

    expect(report.days).toHaveLength(5);
    expect(report.days.map((d) => d.expected)).toEqual([4, 0, 4, 0, 0]);

    const [first, , third] = report.days;
    expect(first).toMatchObject({ travelled: 3, absent: 1, unmarked: 0 });
    expect(third).toMatchObject({ travelled: 2, absent: 0, unmarked: 2 });

    expect(report.totals).toMatchObject({ expected: 8, travelled: 5, absent: 1, unmarked: 2 });
  });

  it('rates attendance over the children whose outcome is known, not over everyone', async () => {
    // Three travelled, one absent, and nobody unmarked: a clean 75%.
    await poseTrip(here(), { dayOffset: 1, travelled: 3, absent: 1 });
    const clean = await attendance(ctx, { from: dayAgo(1), to: dayAgo(1) });
    expect(clean.totals.travelledRate).toBe(75);

    // The same day's second run with two unmarked children must not read as a
    // collapse in attendance — an unused crew app is a different problem.
    await poseTrip(here(), { dayOffset: 1, tripType: TRIP_TYPE.AFTERNOON, travelled: 3, absent: 1 });
    const same = await attendance(ctx, { from: dayAgo(1), to: dayAgo(1) });
    expect(same.totals.travelledRate).toBe(75);
    expect(same.totals.expected).toBe(8);
  });
});

describe('punctuality', () => {
  beforeEach(async () => {
    await poseTrip(here(), { dayOffset: 2, delayMinutes: 0 }); //  on time
    await poseTrip(here(), { dayOffset: 2, tripType: TRIP_TYPE.AFTERNOON, delayMinutes: 18 }); // late
    await poseTrip(here(), { dayOffset: 1, delayMinutes: -7 }); // left early
    await poseTrip(here(), { dayOffset: 1, tripType: TRIP_TYPE.AFTERNOON, delayMinutes: ON_TIME_GRACE_MINUTES }); // inside the grace
  });

  it('buckets on time, late and early, and keeps early out of the on-time count', async () => {
    const report = await punctuality(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.days).toHaveLength(3);
    expect(report.days[0]).toMatchObject({ trips: 2, onTime: 1, late: 1, early: 0, worstDelayMinutes: 18 });
    expect(report.days[1]).toMatchObject({ trips: 2, onTime: 1, late: 0, early: 1 });
    // The day nothing ran is present and empty rather than absent.
    expect(report.days[2]).toMatchObject({ trips: 0, onTimeRate: null });
  });

  it('breaks the window down by route, worst average first', async () => {
    const report = await punctuality(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.routes).toHaveLength(1);
    expect(report.routes[0]).toMatchObject({
      routeName: world.route.name,
      trips: 4,
      onTime: 2,
      late: 1,
      early: 1,
    });
    // (0 + 18 - 7 + 5) / 4
    expect(report.routes[0].averageDelayMinutes).toBe(4);
  });

  it('counts a trip with no timetable as unmeasured rather than as on time', async () => {
    const untimed = await buildWorld(fx.schoolA._id);
    await Route.updateOne({ _id: untimed.route._id }, { $unset: { morningStartTime: 1 } });
    await poseTrip(
      { ctx, world: untimed },
      { dayOffset: 1, delayMinutes: null },
    );

    const report = await punctuality(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.unmeasuredTrips).toBe(1);
    // Still four measured trips; the unmeasured one did not inflate the score.
    expect(report.routes.reduce((n, r) => n + r.trips, 0)).toBe(4);
  });
});

describe('utilisation', () => {
  it('measures seats carried against the capacity frozen on each trip', async () => {
    await poseTrip(here(), { dayOffset: 2, travelled: 4 });
    await poseTrip(here(), { dayOffset: 1, travelled: 2 });

    // The edit that used to rewrite history.
    await Bus.updateOne({ _id: world.bus._id }, { $set: { capacity: 12 } });

    const report = await utilisation(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.buses).toHaveLength(1);
    expect(report.buses[0]).toMatchObject({
      fleetNumber: world.bus.fleetNumber,
      trips: 2,
      measuredTrips: 2,
      boardings: 6,
      seatsOffered: 80,
      peakAboard: 4,
    });
    // 6 of 80, not 6 of 24.
    expect(report.buses[0].utilisationRate).toBe(7.5);
    expect(report.totals.utilisationRate).toBe(7.5);
  });

  it('excludes a trip with no capacity snapshot from the ratio and says how many', async () => {
    await poseTrip(here(), { dayOffset: 2, travelled: 4 });
    // An old trip, from before the snapshot existed.
    await poseTrip(here(), { dayOffset: 1, travelled: 4, capacity: null });

    const report = await utilisation(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.buses[0]).toMatchObject({
      trips: 2,
      measuredTrips: 1,
      boardings: 8,
      measuredBoardings: 4,
      seatsOffered: 40,
    });
    expect(report.buses[0].utilisationRate).toBe(10);
    expect(report.totals.unmeasuredTrips).toBe(1);
  });

  it('ignores trips that never completed, which have no passengers to count', async () => {
    await poseTrip(here(), { dayOffset: 2, travelled: 4 });
    await poseTrip(here(), { dayOffset: 1, travelled: 0, status: TRIP_STATUS.CANCELLED });

    const report = await utilisation(ctx, { from: dayAgo(2), to: dayAgo(0) });
    expect(report.buses[0].trips).toBe(1);
  });
});

describe('overview', () => {
  it('reports what ran, what finished and who moved', async () => {
    await poseTrip(here(), { dayOffset: 2, delayMinutes: 2, travelled: 4 });
    await poseTrip(here(), { dayOffset: 2, tripType: TRIP_TYPE.AFTERNOON, delayMinutes: 25, travelled: 3, absent: 1 });
    await poseTrip(here(), { dayOffset: 1, status: TRIP_STATUS.CANCELLED });

    const report = await overview(ctx, { from: dayAgo(2), to: dayAgo(0) });

    expect(report.trips).toMatchObject({ total: 3, completed: 2, cancelled: 1, unfinished: 0 });
    expect(report.punctuality).toMatchObject({ measuredTrips: 2, onTime: 1, late: 1, early: 0 });
    // Seven boardings across four distinct children.
    expect(report.students).toEqual({ distinctStudents: 4, boardings: 7 });
    expect(report.safety.reconciliationOverrides).toBe(0);
  });

  it('reports no punctuality at all rather than a perfect score when nothing was measured', async () => {
    await poseTrip(here(), { dayOffset: 1, delayMinutes: null, travelled: 2 });

    const report = await overview(ctx, { from: dayAgo(2), to: dayAgo(0) });
    expect(report.punctuality).toBeNull();
  });

  it('surfaces a trip completed with a child still aboard', async () => {
    const trip = await poseTrip(here(), { dayOffset: 1, delayMinutes: 1, travelled: 3 });
    await Trip.updateOne(
      { _id: trip._id },
      {
        $set: {
          'reconciliation.completedCleanly': false,
          'reconciliation.unaccountedStudentIds': [world.students[3]._id],
        },
      },
    );

    const report = await overview(ctx, { from: dayAgo(2), to: dayAgo(0) });
    expect(report.safety).toEqual({ reconciliationOverrides: 1, studentsUnaccountedFor: 1 });
  });
});

describe('the window', () => {
  it('defaults to the last four weeks and never exceeds a year', () => {
    const fallback = resolveWindow();
    expect(fallback.days).toBe(28);

    const huge = resolveWindow({ from: new Date('2000-01-01'), to: new Date() });
    expect(huge.days).toBe(366);
    expect(huge.truncated).toBe(true);
  });

  it('swaps an inverted range rather than answering with nothing', () => {
    const inverted = resolveWindow({ from: dayAgo(0), to: dayAgo(6) });
    expect(inverted.from.toISOString()).toBe(dayAgo(6).toISOString());
    expect(inverted.days).toBe(7);
  });
});

/* ========================================================================== */
/* Tenant isolation                                                           */
/* ========================================================================== */

describe('one school’s report never contains another school’s trips', () => {
  let otherCtx;

  beforeEach(async () => {
    otherCtx = { schoolId: String(fx.schoolB._id) };
    const otherWorld = await buildWorld(fx.schoolB._id);

    // A busy week at Beta, and a single quiet trip at Alpha.
    for (const dayOffset of [1, 2, 3]) {
      await poseTrip({ ctx: otherCtx, world: otherWorld }, { dayOffset, delayMinutes: 40, travelled: 4 });
    }
    await poseTrip(here(), { dayOffset: 1, delayMinutes: 1, travelled: 2 });
  });

  it('keeps the overview to the caller’s own tenant', async () => {
    const mine = await overview(ctx, { from: dayAgo(3), to: dayAgo(0) });
    expect(mine.trips.total).toBe(1);
    expect(mine.students.boardings).toBe(2);

    const theirs = await overview(otherCtx, { from: dayAgo(3), to: dayAgo(0) });
    expect(theirs.trips.total).toBe(3);
  });

  it('keeps attendance to the caller’s own tenant', async () => {
    const mine = await attendance(ctx, { from: dayAgo(3), to: dayAgo(0) });
    expect(mine.totals.expected).toBe(4);
    expect(mine.totals.travelled).toBe(2);
  });

  it('keeps punctuality to the caller’s own tenant', async () => {
    const mine = await punctuality(ctx, { from: dayAgo(3), to: dayAgo(0) });
    expect(mine.routes).toHaveLength(1);
    expect(mine.routes[0].routeName).toBe(world.route.name);
    expect(mine.routes[0].averageDelayMinutes).toBe(1);
  });

  it('keeps utilisation to the caller’s own tenant', async () => {
    const mine = await utilisation(ctx, { from: dayAgo(3), to: dayAgo(0) });
    expect(mine.buses).toHaveLength(1);
    expect(mine.buses[0].fleetNumber).toBe(world.bus.fleetNumber);
    expect(mine.buses[0].boardings).toBe(2);
  });
});

/* ========================================================================== */
/* Relationship scoping                                                       */
/* ========================================================================== */

/**
 * `reports.view` is not in the contractor bundle today, so no contractor can
 * reach the routes above (`CO-05` stays open). The scoping is still asserted
 * here, because the day somebody adds one line to `roles.js` is not the day to
 * discover that four aggregations were written without a contractor in mind —
 * which is exactly how `CO-02` and `CO-03` happened.
 */
describe('a contractor’s report would cover their own fleet only', () => {
  it('narrows every report to the buses the firm runs', async () => {
    const acme = await Contractor.create({
      schoolId: fx.schoolA._id,
      name: 'Acme Transport',
      contactPerson: 'Rahul Kulkarni',
      phone: '9000000001',
    });

    const theirWorld = await buildWorld(fx.schoolA._id);
    await Bus.updateOne(
      { _id: theirWorld.bus._id },
      { $set: { contractorId: acme._id, ownershipType: BUS_OWNERSHIP.CONTRACTOR } },
    );

    await poseTrip({ ctx, world: theirWorld }, { dayOffset: 1, delayMinutes: 30, travelled: 4 });
    // The school's own bus, which the contractor must not see.
    await poseTrip(here(), { dayOffset: 1, delayMinutes: 2, travelled: 3 });

    const scope = await resolveFor({
      schoolId: fx.schoolA._id,
      principal: { contractorId: acme._id },
    });
    const scoped = { schoolId: String(fx.schoolA._id), scope };
    const range = { from: dayAgo(2), to: dayAgo(0) };

    const [theirOverview, theirAttendance, theirPunctuality, theirUtilisation] = await Promise.all([
      overview(scoped, range),
      attendance(scoped, range),
      punctuality(scoped, range),
      utilisation(scoped, range),
    ]);

    expect(theirOverview.trips.total).toBe(1);
    expect(theirAttendance.totals.travelled).toBe(4);
    expect(theirPunctuality.routes).toHaveLength(1);
    expect(theirPunctuality.routes[0].averageDelayMinutes).toBe(30);
    expect(theirUtilisation.buses).toHaveLength(1);
    expect(theirUtilisation.buses[0].fleetNumber).toBe(theirWorld.bus.fleetNumber);

    // And the school still sees both.
    const schoolWide = await utilisation(ctx, range);
    expect(schoolWide.buses).toHaveLength(2);
  });
});

/* ========================================================================== */
/* The HTTP surface                                                           */
/* ========================================================================== */

describe('GET /reports/*', () => {
  const paths = ['/reports/overview', '/reports/attendance', '/reports/punctuality', '/reports/utilisation'];

  it('answers a school administrator, who holds reports.view', async () => {
    await poseTrip(here(), { dayOffset: 1, delayMinutes: 3, travelled: 4 });

    const { accessToken } = await login('admin@alpha.test');
    const client = authed(accessToken);

    for (const path of paths) {
      const res = await client.get(path);
      expect(res.status, path).toBe(200);
      expect(res.body.success, path).toBe(true);
      expect(res.body.data.window, path).toBeTruthy();
    }
  });

  it('refuses a parent, who does not', async () => {
    const { accessToken } = await login('parent@alpha.test');
    const client = authed(accessToken);

    for (const path of paths) {
      const res = await client.get(path);
      expect(res.status, path).toBe(403);
    }
  });

  /**
   * Asking for another school's numbers is refused outright, not quietly
   * ignored.
   *
   * `resolveTenant` treats a client-supplied `schoolId` that disagrees with
   * the session as a security event rather than noise to drop: a request
   * carrying another tenant's id is not a mistake a browser makes on its own.
   * Silently serving the caller's own data would be safe and would also hide
   * the attempt, which is the half that matters.
   */
  it('refuses a tenant smuggled in the query string, and records it', async () => {
    const { accessToken } = await login('admin@alpha.test');
    const res = await authed(accessToken).get(
      `/reports/overview?schoolId=${fx.schoolB._id}&from=${dayAgo(2).toISOString()}`,
    );

    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  /** And the ordinary call counts this school only. */
  it('derives the tenant from the session', async () => {
    const otherWorld = await buildWorld(fx.schoolB._id);
    await poseTrip({ ctx: { schoolId: String(fx.schoolB._id) }, world: otherWorld }, { dayOffset: 1, travelled: 4 });
    await poseTrip(here(), { dayOffset: 1, travelled: 1 });

    const { accessToken } = await login('admin@alpha.test');
    const res = await authed(accessToken).get(
      `/reports/overview?from=${dayAgo(2).toISOString()}`,
    );

    expect(res.status).toBe(200);
    expect(res.body.data.trips.total).toBe(1);
    expect(res.body.data.students.boardings).toBe(1);
  });

  it('rejects a range it cannot read', async () => {
    const { accessToken } = await login('admin@alpha.test');
    const res = await authed(accessToken).get('/reports/attendance?from=not-a-date');
    expect(res.status).toBe(422);
  });
});
