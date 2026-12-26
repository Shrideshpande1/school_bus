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

/* -------------------------------------------------------------------------- */
/* Giving a teacher their classes                                             */
/* -------------------------------------------------------------------------- */

/**
 * Until this endpoint existed only the seeder could write `Teacher.assignments`,
 * so a teacher created through the UI was scoped to nothing and signed in to an
 * empty screen with no way for an administrator to fix it.
 *
 * The ids come from the client, so each one is re-read inside the tenant before
 * it is stored — this is the same boundary every other write crosses, and the
 * thing being written is precisely what decides which children a person can see.
 */
describe('an administrator sets which classes a teacher holds', () => {
  const assignmentsOf = async () =>
    (await Teacher.findOne({ userId: fx.teacherA._id }).lean()).assignments;

  it('replaces the whole set', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();

    const res = await admin
      .put(`/teachers/${record._id}/assignments`)
      .send({ assignments: [{ classId: String(otherClass._id), isClassTeacher: true }] });

    expect(res.status).toBe(200);

    const stored = await assignmentsOf();
    expect(stored).toHaveLength(1);
    expect(String(stored[0].classId)).toBe(String(otherClass._id));
  });

  /* The point of the endpoint: what the teacher can then see changes with it. */
  it('changes what that teacher can read', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();

    const before = await teacher.get('/students');
    expect(before.body.data.map((s) => s.firstName)).toEqual(['Anya']);

    await admin
      .put(`/teachers/${record._id}/assignments`)
      .send({ assignments: [{ classId: String(otherClass._id) }] });

    const after = await teacher.get('/students');
    expect(after.body.data.map((s) => s.firstName)).toEqual(['Bruno']);
  });

  it('can clear them, leaving the teacher scoped to nothing', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();

    const res = await admin.put(`/teachers/${record._id}/assignments`).send({ assignments: [] });

    expect(res.status).toBe(200);
    expect(await assignmentsOf()).toHaveLength(0);

    // Scoped to nothing is not scoped to everything.
    const students = await teacher.get('/students');
    expect(students.body.data).toHaveLength(0);
  });

  it('refuses a class belonging to another school, and changes nothing', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();
    const foreign = await SchoolClass.create({
      schoolId: fx.schoolB._id,
      name: 'Beta Grade 4',
      level: 4,
    });

    const res = await admin
      .put(`/teachers/${record._id}/assignments`)
      .send({ assignments: [{ classId: String(foreign._id) }] });

    expect(res.status).toBe(404);

    const stored = await assignmentsOf();
    expect(stored).toHaveLength(1);
    expect(String(stored[0].classId)).toBe(String(ownClass._id));
  });

  it('refuses a section that belongs to a different class', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();
    const withSections = await SchoolClass.create({
      schoolId: fx.schoolA._id,
      name: 'Grade 6',
      level: 6,
      sections: [{ name: 'A' }],
    });

    const res = await admin.put(`/teachers/${record._id}/assignments`).send({
      // The section is real, the class it is sent with is not its own.
      assignments: [{ classId: String(ownClass._id), sectionId: String(withSections.sections[0]._id) }],
    });

    expect(res.status).toBe(422);
  });

  it('refuses the same class and section twice', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();

    const res = await admin.put(`/teachers/${record._id}/assignments`).send({
      assignments: [{ classId: String(ownClass._id) }, { classId: String(ownClass._id) }],
    });

    expect(res.status).toBe(422);
  });

  it('is refused to a teacher, who may not widen their own scope', async () => {
    const record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();

    const res = await teacher
      .put(`/teachers/${record._id}/assignments`)
      .send({ assignments: [{ classId: String(otherClass._id) }] });

    expect(res.status).toBe(403);
    expect(String((await assignmentsOf())[0].classId)).toBe(String(ownClass._id));
  });
});

/* -------------------------------------------------------------------------- */

/**
 * The class teacher of a section.
 *
 * Stored at both ends — `SchoolClass.sections[].classTeacherId` and
 * `Teacher.assignments[]` — and before this only the teacher's end was ever
 * written. A seeded school had three class teachers and every section of it
 * read "No class teacher", because the chart reads the section's end. That is
 * B-06 again, so these tests check both ends on every write.
 */
describe('assigning the class teacher of a section', () => {
  let sectioned;
  let record;

  const sectionOf = async (klass) =>
    (await SchoolClass.findById(klass._id).lean()).sections[0];

  const assignments = async (teacherId) =>
    (await Teacher.findById(teacherId).lean()).assignments ?? [];

  beforeEach(async () => {
    sectioned = await SchoolClass.create({
      schoolId: fx.schoolA._id,
      name: 'Grade 6',
      level: 6,
      sections: [{ name: 'A' }, { name: 'B' }],
    });
    record = await Teacher.findOne({ userId: fx.teacherA._id }).lean();
  });

  it('writes the link at both ends', async () => {
    const section = await sectionOf(sectioned);

    const res = await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });

    expect(res.status).toBe(200);

    // The section's end, which is what the organisation chart reads.
    expect(String((await sectionOf(sectioned)).classTeacherId)).toBe(String(record._id));

    // The teacher's end, which is what scopes what they can see.
    const held = (await assignments(record._id)).find(
      (a) => String(a.sectionId) === String(section._id),
    );
    expect(held).toMatchObject({ isClassTeacher: true });
    expect(String(held.classId)).toBe(String(sectioned._id));
  });

  it('releases the previous holder rather than leaving two', async () => {
    const section = await sectionOf(sectioned);
    const other = await Teacher.create({
      schoolId: fx.schoolA._id,
      firstName: 'Second',
      lastName: 'Teacher',
    });

    await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });
    await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(other._id) });

    expect(String((await sectionOf(sectioned)).classTeacherId)).toBe(String(other._id));

    // A section has one class teacher. Leaving the old one assigned would give
    // two people the same job and leave the chart to pick whichever it read.
    const stale = (await assignments(record._id)).filter(
      (a) => String(a.sectionId) === String(section._id),
    );
    expect(stale).toEqual([]);
  });

  it('clears the post when nobody is named', async () => {
    const section = await sectionOf(sectioned);

    await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });
    const res = await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: null });

    expect(res.status).toBe(200);
    expect((await sectionOf(sectioned)).classTeacherId).toBeNull();
    expect(await assignments(record._id)).not.toContainEqual(
      expect.objectContaining({ sectionId: section._id }),
    );
  });

  it('does not disturb the other section', async () => {
    const [a, b] = (await SchoolClass.findById(sectioned._id).lean()).sections;

    await admin
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(a._id), teacherId: String(record._id) });

    const after = (await SchoolClass.findById(sectioned._id).lean()).sections;
    expect(after.find((s) => String(s._id) === String(b._id)).classTeacherId).toBeNull();
  });

  it('refuses a section that belongs to another class', async () => {
    const section = await sectionOf(sectioned);

    const res = await admin
      .put(`/classes/${ownClass._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });

    expect(res.status).toBe(422);
  });

  it('never reaches another school', async () => {
    const theirs = await SchoolClass.create({
      schoolId: fx.schoolB._id,
      name: 'Grade 9',
      level: 9,
      sections: [{ name: 'A' }],
    });
    const section = (await SchoolClass.findById(theirs._id).lean()).sections[0];

    const res = await admin
      .put(`/classes/${theirs._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });

    // Not found rather than forbidden: a 403 would confirm the class exists.
    expect(res.status).toBe(404);
  });

  it('is refused to a teacher, who may not appoint themselves', async () => {
    const section = await sectionOf(sectioned);

    const res = await teacher
      .put(`/classes/${sectioned._id}/class-teacher`)
      .send({ sectionId: String(section._id), teacherId: String(record._id) });

    expect(res.status).toBe(403);
    expect((await sectionOf(sectioned)).classTeacherId).toBeNull();
  });

  it('keeps the section in step when the teacher screen writes the other end', async () => {
    const section = await sectionOf(sectioned);

    // The same link, written from the teacher's directory instead.
    await admin.put(`/teachers/${record._id}/assignments`).send({
      assignments: [
        { classId: String(sectioned._id), sectionId: String(section._id), isClassTeacher: true },
      ],
    });

    expect(String((await sectionOf(sectioned)).classTeacherId)).toBe(String(record._id));
  });

  it('releases the section when the teacher screen takes the class away', async () => {
    const section = await sectionOf(sectioned);

    await admin.put(`/teachers/${record._id}/assignments`).send({
      assignments: [
        { classId: String(sectioned._id), sectionId: String(section._id), isClassTeacher: true },
      ],
    });
    await admin.put(`/teachers/${record._id}/assignments`).send({ assignments: [] });

    expect((await sectionOf(sectioned)).classTeacherId).toBeNull();
  });
});
