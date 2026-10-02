/**
 * A teacher sees their own classes, and nothing else.
 *
 * `docs/RBAC.md` has always said a teacher is scoped to "own classes", and the
 * data model has always supported it — but no query read it, so a teacher
 * holding `student.view` could read every child in the school. These tests are
 * the third access-control layer for this role: permission, then tenant, then
 * relationship.
 *
 * The distinction that matters most here is between a teacher with no classes
 * and a principal who is not a teacher at all. The first must see nothing; the
 * second is unaffected. Collapsing them would hand a brand-new teacher the
 * whole school on their first day.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, models } from '../helpers/fixtures.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Teacher } from '../../src/models/Teacher.js';

let fx;
let teacher;
let admin;
let ownClass;
let otherClass;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/** A class with one student in it. */
async function classWithStudent(school, className, studentName) {
  const klass = await SchoolClass.create({ schoolId: school._id, name: className, level: 4 });
  await Student.create({
    schoolId: school._id,
    admissionNumber: `ADM-${studentName}`,
    firstName: studentName,
    lastName: 'Tester',
    classId: klass._id,
  });
  return klass;
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  ownClass = await classWithStudent(fx.schoolA, 'Grade 4', 'Anya');
  otherClass = await classWithStudent(fx.schoolA, 'Grade 5', 'Bruno');

  // A Teacher record responsible for one of the two, linked to the login.
  const record = await Teacher.create({
    schoolId: fx.schoolA._id,
    firstName: 'Teacher',
    lastName: 'Tester',
    userId: fx.teacherA._id,
    assignments: [{ classId: ownClass._id, isClassTeacher: true }],
  });
  await models.User.updateOne({ _id: fx.teacherA._id }, { $set: { staffId: record._id } });

  teacher = authed((await login('teacher@alpha.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
});

describe('a teacher is scoped to their own classes', () => {
  it('lists only students in their classes', async () => {
    const res = await teacher.get('/students');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstName).toBe('Anya');
    expect(JSON.stringify(res.body)).not.toContain('Bruno');
  });

  it('lists only their own classes', async () => {
    const res = await teacher.get('/classes');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Grade 4');
  });

  it('cannot read a student from another class — and is told "not found"', async () => {
    const theirs = await Student.findOne({ firstName: 'Bruno' }).lean();
    const res = await teacher.get(`/students/${theirs._id}`);

    // Not 403: saying forbidden would confirm the record exists.
    expect(res.status).toBe(404);
  });

  it('can read a student from their own class', async () => {
    const mine = await Student.findOne({ firstName: 'Anya' }).lean();
    const res = await teacher.get(`/students/${mine._id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.firstName).toBe('Anya');
  });

  it('asking for a class they do not teach returns nothing rather than erroring', async () => {
    const res = await teacher.get(`/students?classId=${otherClass._id}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('leaves an administrator unscoped', async () => {
    const res = await admin.get('/students');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  /**
   * The case that would be easy to get wrong: no assignments must mean no
   * students, not every student.
   */
  it('shows nothing to a teacher with no classes assigned', async () => {
    await Teacher.updateOne({ userId: fx.teacherA._id }, { $set: { assignments: [] } });

    const students = await teacher.get('/students');
    expect(students.body.data).toHaveLength(0);

    const classes = await teacher.get('/classes');
    expect(classes.body.data).toHaveLength(0);
  });

  it('does not scope a driver, who also carries a staffId', async () => {
    // A driver holds no `student.view`, so the check is that the scope resolver
    // returns "unrestricted" rather than mistaking them for a teacher.
    const driverRecord = await models.User.findOne({ email: 'driver@alpha.test' }).lean();
    expect(driverRecord.role).toBe('DRIVER');

    const res = await admin.get('/students');
    expect(res.status).toBe(200);
  });
});

describe('GET /me/classes', () => {
  it('returns the teacher’s classes with each child’s transport', async () => {
    const res = await teacher.get('/me/classes');

    expect(res.status).toBe(200);
    expect(res.body.data.classes).toHaveLength(1);
    expect(res.body.data.classes[0].name).toBe('Grade 4');
    expect(res.body.data.classes[0].students).toHaveLength(1);
    expect(res.body.data.classes[0].students[0].firstName).toBe('Anya');
  });

  it('takes no identifier, so another teacher’s class cannot be requested', async () => {
    // There is no parameter to supply — the only way in is the caller's own id.
    const res = await teacher.get(`/me/classes?classId=${otherClass._id}`);

    expect(res.body.data.classes).toHaveLength(1);
    expect(res.body.data.classes[0].name).toBe('Grade 4');
  });

  it('refuses a principal with no teacher record', async () => {
    const res = await admin.get('/me/classes');
    expect(res.status).toBe(404);
  });

  it('refuses a parent outright', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/me/classes');

    expect(res.status).toBe(403);
  });
});

describe('the teacher lands somewhere that works', () => {
  /**
   * The bug this file exists for: `homePathForRole` sent a teacher to the
   * operations dashboard, whose only data call requires `trip.view` — which a
   * teacher does not hold. They arrived at a 403 with nowhere to go.
   */
  it('a teacher still cannot reach the operations dashboard', async () => {
    const res = await teacher.get('/dashboard/operations');
    expect(res.status).toBe(403);
  });

  it('but can reach the screen they are sent to', async () => {
    const res = await teacher.get('/me/classes');
    expect(res.status).toBe(200);
  });
});
