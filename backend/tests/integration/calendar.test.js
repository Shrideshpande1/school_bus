/**
 * Timetables, events and holidays.
 *
 * Three things are worth testing and the rest is CRUD.
 *
 * **A teacher owns their own class's timetable and nobody else's.** The
 * narrowing is the same `classScopeFor` seam the student list uses, so the
 * tests here are about it being applied to a *write*, which is the first time
 * it has been.
 *
 * **A revision supersedes rather than overwrites**, because an acknowledgeable
 * history is the whole reason the model keeps versions.
 *
 * **A declared holiday stops the buses.** That is the operational half, and
 * the one with a consequence beyond the calendar screen: before it, a holiday
 * produced a full morning of trips and a reconciliation alert for every child
 * who did not board a bus that never ran.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { createTrip } from '../../src/services/tripService.js';
import { isTransportHoliday } from '../../src/services/calendarService.js';
import { Timetable } from '../../src/models/Timetable.js';
import { Holiday } from '../../src/models/Holiday.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Teacher } from '../../src/models/Teacher.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Route } from '../../src/models/Route.js';
import { User } from '../../src/models/User.js';
import { BUS_OWNERSHIP, TRIP_TYPE, AUDIT_ACTION } from '../../src/constants/domain.js';

let fx;
let admin;
let teacher;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

const MONDAY = [
  { day: 'MON', order: 1, startTime: '08:00', endTime: '08:40', subject: 'Mathematics' },
  { day: 'MON', order: 2, startTime: '08:45', endTime: '09:25', subject: 'Marathi' },
];

async function buildSchool(schoolId) {
  const [mine, theirs] = await SchoolClass.create([
    { schoolId, name: '5', level: 5 },
    { schoolId, name: '8', level: 8 },
  ]);

  const teacherUser = await User.findOne({ email: 'teacher@alpha.test' });

  // The teacher record the principal's `staffId` resolves to — this is what
  // makes them class-scoped rather than their role name.
  const teacherRecord = await Teacher.create({
    schoolId,
    firstName: 'Meera',
    lastName: 'Kulkarni',
    userId: teacherUser._id,
    assignments: [{ classId: mine._id, isClassTeacher: true }],
  });

  await User.updateOne({ _id: teacherUser._id }, { $set: { staffId: teacherRecord._id } });

  const route = await Route.create({ schoolId, name: 'North', code: 'N1' });
  // Crewed, because a trip without a driver and caretaker is refused.
  const driver = await Driver.create({ schoolId, firstName: 'Rahul', lastName: 'Patil', phone: '+91 92000 10001' });
  const caretaker = await Caretaker.create({ schoolId, firstName: 'Sneha', lastName: 'Jadhav', phone: '+91 92000 20001' });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: 'BUS-001',
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: 'MH-24-CA-1001',
    chassisNumber: 'CHASSIS-CAL',
    capacity: 40,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  return { mine, theirs, teacherRecord, route, bus, driver, caretaker };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  world = await buildSchool(fx.schoolA._id);

  admin = authed((await login('admin@alpha.test')).accessToken);
  teacher = authed((await login('teacher@alpha.test')).accessToken);
});

describe('a teacher publishes their own class’s timetable', () => {
  it('publishes one, in reading order', async () => {
    const res = await teacher.post('/timetables').send({
      classId: String(world.mine._id),
      periods: [MONDAY[1], MONDAY[0]], // out of order on purpose
    });

    expect(res.status).toBe(201);
    expect(res.body.data.version).toBe(1);
    expect(res.body.data.periods.map((p) => p.subject)).toEqual(['Mathematics', 'Marathi']);
  });

  it('refuses a class they do not teach', async () => {
    const res = await teacher.post('/timetables').send({
      classId: String(world.theirs._id),
      periods: MONDAY,
    });

    expect(res.status).toBe(403);
    expect(await Timetable.countDocuments({})).toBe(0);
  });

  it('lists only their own classes’ timetables', async () => {
    await admin.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });
    await admin.post('/timetables').send({ classId: String(world.theirs._id), periods: MONDAY });

    const mine = await teacher.get('/timetables');
    expect(mine.body.data).toHaveLength(1);

    // The office is not class-scoped and sees both.
    const office = await admin.get('/timetables');
    expect(office.body.data).toHaveLength(2);
  });

  it('refuses a parent the right to publish one', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.post('/timetables').send({
      classId: String(world.mine._id),
      periods: MONDAY,
    });

    expect(res.status).toBe(403);
  });

  it('refuses a period with a malformed time', async () => {
    const res = await teacher.post('/timetables').send({
      classId: String(world.mine._id),
      periods: [{ ...MONDAY[0], startTime: '8am' }],
    });

    expect(res.status).toBe(422);
  });
});

describe('a revision supersedes rather than overwrites', () => {
  it('keeps the old version and numbers the new one', async () => {
    await teacher.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });

    const second = await teacher.post('/timetables').send({
      classId: String(world.mine._id),
      periods: [{ ...MONDAY[0], subject: 'Science' }],
      changeNote: 'Games moved to Wednesday.',
    });

    expect(second.status).toBe(201);
    expect(second.body.data.version).toBe(2);

    // Both rows survive; exactly one of them is current.
    expect(await Timetable.countDocuments({ classId: world.mine._id })).toBe(2);
    expect(
      await Timetable.countDocuments({ classId: world.mine._id, supersededAt: null }),
    ).toBe(1);
  });

  it('serves the newest as the current one', async () => {
    await teacher.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });
    await teacher.post('/timetables').send({
      classId: String(world.mine._id),
      periods: [{ ...MONDAY[0], subject: 'Science' }],
    });

    const res = await teacher.get(`/timetables/class/${world.mine._id}`);
    expect(res.body.data.periods[0].subject).toBe('Science');
    expect(res.body.data.version).toBe(2);
  });

  it('shows the history, with what changed', async () => {
    await teacher.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });
    await teacher.post('/timetables').send({
      classId: String(world.mine._id),
      periods: MONDAY,
      changeNote: 'Games moved to Wednesday.',
    });

    const res = await teacher.get(`/timetables/class/${world.mine._id}/history`);

    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0].version).toBe(2);
    expect(res.body.data[0].changeNote).toBe('Games moved to Wednesday.');
  });
});

describe('a declared holiday stops the buses', () => {
  /** `POST /trips` takes `YYYY-MM-DD`; `POST /holidays` coerces either. */
  const calendarDay = (d) => d.toISOString().slice(0, 10);

  const tomorrow = () => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + 1);
    return d;
  };

  it('refuses to create a trip on one', async () => {
    const day = tomorrow();

    await admin.post('/holidays').send({ name: 'Independence Day', date: day.toISOString() });

    const ctx = { schoolId: String(fx.schoolA._id) };
    await expect(
      createTrip(ctx, {
        busId: world.bus._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
        serviceDate: day,
      }),
    ).rejects.toThrow(/declared holiday/i);
  });

  it('creates it anyway when the exception is asked for', async () => {
    const day = tomorrow();
    await admin.post('/holidays').send({ name: 'Exam day', date: day.toISOString() });

    const ctx = { schoolId: String(fx.schoolA._id) };
    const { trip } = await createTrip(
      ctx,
      {
        busId: world.bus._id,
        routeId: world.route._id,
        tripType: TRIP_TYPE.MORNING,
        serviceDate: day,
      },
      { allowOnHoliday: true },
    );

    expect(trip.publicId).toBeTruthy();
  });

  /*
   * Through HTTP, not the service. The two tests above prove the rule and the
   * override in `createTrip`; this proves a caller can reach them. The
   * override existed in the service and on no route, so the refusal's own
   * advice — "create it anyway if this is an exception" — could not be taken
   * from the product at all.
   */
  it('refuses over HTTP, with the holiday named', async () => {
    const day = tomorrow();
    await admin.post('/holidays').send({ name: 'Diwali', date: day.toISOString() });

    const res = await admin.post('/trips').send({
      busId: String(world.bus._id),
      routeId: String(world.route._id),
      tripType: TRIP_TYPE.MORNING,
      // The route takes a calendar day, not an instant. The service-level
      // tests above pass a Date straight in and so never met this rule.
      serviceDate: calendarDay(day),
    });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Diwali/);
  });

  it('takes the exception over HTTP, and records that it was taken', async () => {
    const day = tomorrow();
    await admin.post('/holidays').send({ name: 'Exam shuttle day', date: day.toISOString() });

    const res = await admin.post('/trips').send({
      busId: String(world.bus._id),
      routeId: String(world.route._id),
      tripType: TRIP_TYPE.MORNING,
      serviceDate: calendarDay(day),
      allowOnHoliday: true,
    });

    expect(res.status).toBe(201);

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.TRIP_CREATED,
      'target.publicId': res.body.data.trip.publicId,
    }).lean();

    expect(audit?.context?.onHoliday).toBe(true);
  });

  it('does not mark an ordinary trip as a holiday exception', async () => {
    const res = await admin.post('/trips').send({
      busId: String(world.bus._id),
      routeId: String(world.route._id),
      tripType: TRIP_TYPE.MORNING,
      serviceDate: calendarDay(tomorrow()),
    });

    expect(res.status).toBe(201);

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.TRIP_CREATED,
      'target.publicId': res.body.data.trip.publicId,
    }).lean();

    expect(audit?.context?.onHoliday).toBeUndefined();
  });

  it('leaves the buses running for a holiday that does not affect transport', async () => {
    const day = tomorrow();

    await admin.post('/holidays').send({
      name: 'Class 10 study leave',
      date: day.toISOString(),
      affectsTransport: false,
    });

    expect((await isTransportHoliday(String(fx.schoolA._id), day)).holiday).toBe(false);
  });

  it('covers every day of a vacation, not just the first', async () => {
    const start = tomorrow();
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);

    await admin.post('/holidays').send({
      name: 'Diwali',
      date: start.toISOString(),
      endDate: end.toISOString(),
    });

    const middle = new Date(start);
    middle.setUTCDate(middle.getUTCDate() + 3);

    expect((await isTransportHoliday(String(fx.schoolA._id), middle)).holiday).toBe(true);

    const after = new Date(end);
    after.setUTCDate(after.getUTCDate() + 1);
    expect((await isTransportHoliday(String(fx.schoolA._id), after)).holiday).toBe(false);
  });

  it('stops applying once it is withdrawn', async () => {
    const day = tomorrow();
    const created = await admin
      .post('/holidays')
      .send({ name: 'Cancelled holiday', date: day.toISOString() });

    await admin.post(`/holidays/${created.body.data.publicId}/withdraw`).send({});

    expect((await isTransportHoliday(String(fx.schoolA._id), day)).holiday).toBe(false);
    // Withdrawn, not deleted: the decision leaves a trace.
    expect(await Holiday.countDocuments({})).toBe(1);
  });

  it('never reads another school’s holidays', async () => {
    const day = tomorrow();
    await admin.post('/holidays').send({ name: 'Alpha only', date: day.toISOString() });

    expect((await isTransportHoliday(String(fx.schoolB._id), day)).holiday).toBe(false);
  });

  it('refuses a teacher the right to declare one', async () => {
    const res = await teacher.post('/holidays').send({ name: 'Nope', date: new Date().toISOString() });
    expect(res.status).toBe(403);
  });
});

describe('the family calendar answers everything in one call', () => {
  it('carries the child’s timetable, the holidays and the events that concern them', async () => {
    const klass = world.mine;

    const student = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-CAL',
      firstName: 'Aarav',
      lastName: 'Deshpande',
      classId: klass._id,
      parentUserIds: [fx.parentA._id],
    });
    await User.updateOne({ _id: fx.parentA._id }, { $addToSet: { childStudentIds: student._id } });

    await admin.post('/timetables').send({ classId: String(klass._id), periods: MONDAY });
    await admin.post('/holidays').send({ name: 'Diwali', date: new Date().toISOString() });
    await admin.post('/events').send({
      title: 'Annual day',
      startsOn: new Date().toISOString(),
      kind: 'FUNCTION',
    });
    await admin.post('/events').send({
      title: 'Class 8 exam briefing',
      startsOn: new Date().toISOString(),
      classIds: [String(world.theirs._id)],
    });

    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/me/calendar');

    expect(res.status).toBe(200);
    expect(res.body.data.children[0].name).toBe('Aarav Deshpande');

    // ADR-017: what reaches a client is the public id, never the ObjectId.
    expect(res.body.data.children[0].id).toBe(student.publicId);
    expect(res.body.data.children[0].id).not.toBe(String(student._id));
    expect(res.body.data.timetables).toHaveLength(1);
    expect(res.body.data.holidays.map((h) => h.name)).toEqual(['Diwali']);

    // School-wide events are theirs; another class's are not.
    expect(res.body.data.events.map((e) => e.title)).toEqual(['Annual day']);
  });

  it('takes no identifier, so another family cannot be asked for', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/me/calendar');

    expect(res.status).toBe(200);
    expect(res.body.data.children).toEqual([]);
  });
});

describe('events', () => {
  it('records one the transport desk has to know about', async () => {
    const res = await admin.post('/events').send({
      title: 'Sports day',
      kind: 'SPORTS',
      startsOn: new Date().toISOString(),
      affectsTransport: true,
      transportNote: 'Buses leave at 15:30 rather than 14:30.',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.affectsTransport).toBe(true);
  });

  it('drops a cancelled one from the calendar without deleting it', async () => {
    const created = await admin
      .post('/events')
      .send({ title: 'Parents meeting', startsOn: new Date().toISOString() });

    await admin.post(`/events/${created.body.data.publicId}/cancel`).send({});

    expect((await admin.get('/events')).body.data).toHaveLength(0);
  });

  it('refuses a teacher the right to create one', async () => {
    const res = await teacher
      .post('/events')
      .send({ title: 'Unofficial trip', startsOn: new Date().toISOString() });

    expect(res.status).toBe(403);
  });
});

/**
 * `SC-31`. The office is not a teacher and holds no class of its own, so
 * `classScopeFor` returns null for it and the narrowing that binds a teacher
 * to their own class must not bind the administrator correcting it.
 */
describe('the office oversees what teachers publish', () => {
  it('publishes a timetable for a class it does not teach', async () => {
    const res = await admin
      .post('/timetables')
      .send({ classId: String(world.theirs._id), periods: MONDAY });

    expect(res.status).toBe(201);
    expect(res.body.data.version).toBe(1);
  });

  it('corrects a teacher’s own timetable, and the correction is the current one', async () => {
    await teacher.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });

    const corrected = await admin.post('/timetables').send({
      classId: String(world.mine._id),
      periods: [{ ...MONDAY[0], subject: 'Mathematics (double)' }],
      changeNote: 'Corrected by the office.',
    });

    expect(corrected.status).toBe(201);
    expect(corrected.body.data.version).toBe(2);

    const current = await teacher.get(`/timetables/class/${world.mine._id}`);
    expect(current.body.data.periods[0].subject).toBe('Mathematics (double)');
    expect(current.body.data.changeNote).toBe('Corrected by the office.');
  });

  it('sees every class’s timetable, not one teacher’s', async () => {
    await admin.post('/timetables').send({ classId: String(world.mine._id), periods: MONDAY });
    await admin.post('/timetables').send({ classId: String(world.theirs._id), periods: MONDAY });

    expect((await admin.get('/timetables')).body.data).toHaveLength(2);
    // The teacher still sees only their own, from the same endpoint.
    expect((await teacher.get('/timetables')).body.data).toHaveLength(1);
  });
});

describe('correcting an event', () => {
  it('changes the date without creating a second event', async () => {
    const created = await admin.post('/events').send({
      title: 'Parents meeting',
      startsOn: '2026-03-10T00:00:00.000Z',
    });

    const res = await admin
      .patch(`/events/${created.body.data.publicId}`)
      .send({ startsOn: '2026-03-17T00:00:00.000Z', description: 'Moved by a week.' });

    expect(res.status).toBe(200);
    expect(res.body.data.startsOn).toContain('2026-03-17');
    expect((await admin.get('/events')).body.data).toHaveLength(1);
  });

  it('refuses a teacher', async () => {
    const created = await admin
      .post('/events')
      .send({ title: 'Sports day', startsOn: new Date().toISOString() });

    const res = await teacher
      .patch(`/events/${created.body.data.publicId}`)
      .send({ title: 'Cancelled' });

    expect(res.status).toBe(403);
  });
});
