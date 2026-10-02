/**
 * The people directory.
 *
 * The parent list is the part worth testing here. It is the only endpoint that
 * returns user accounts in bulk, so it is the one with the most to leak: the
 * other school's families, or a password hash on an account that happens to
 * have one.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { User } from '../../src/models/User.js';

let fx;
let adminA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  adminA = authed((await login('admin@alpha.test')).accessToken);
});

/** A class and a student, linked to a parent, in one school. */
async function linkChild({ school, parent, firstName }) {
  const klass = await SchoolClass.create({ schoolId: school._id, name: 'Grade 4', level: 4 });

  const student = await Student.create({
    schoolId: school._id,
    admissionNumber: `ADM-${firstName}`,
    firstName,
    lastName: 'Tester',
    classId: klass._id,
    parentUserIds: [parent._id],
  });

  await User.updateOne({ _id: parent._id }, { $addToSet: { childStudentIds: student._id } });
  return student;
}

describe('GET /parents', () => {
  it('lists only the parents of the caller’s school', async () => {
    const res = await adminA.get('/parents');

    expect(res.status).toBe(200);
    const emails = res.body.data.map((p) => p.email);
    expect(emails).toContain('parent@alpha.test');
    expect(emails).not.toContain('parent@beta.test');
  });

  it('returns each parent’s linked children', async () => {
    await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });

    const res = await adminA.get('/parents');
    const parent = res.body.data.find((p) => p.email === 'parent@alpha.test');

    expect(parent.children).toHaveLength(1);
    expect(parent.children[0].firstName).toBe('Anya');
  });

  it('never leaks another school’s children through the link', async () => {
    // Both parents have a child; only Alpha's may appear for Alpha's admin.
    await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });
    await linkChild({ school: fx.schoolB, parent: fx.parentB, firstName: 'Bina' });

    const res = await adminA.get('/parents');

    expect(JSON.stringify(res.body)).not.toContain('Bina');
  });

  it('never returns credentials', async () => {
    const res = await adminA.get('/parents');
    const serialized = JSON.stringify(res.body);

    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('googleSub');
    expect(serialized).not.toContain('childStudentIds');
  });

  it('shows a parent with no children as having none, rather than omitting them', async () => {
    const res = await adminA.get('/parents');
    const parent = res.body.data.find((p) => p.email === 'parent@alpha.test');

    expect(parent.children).toEqual([]);
  });

  it('refuses a parent reading the directory', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/parents');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses a driver reading the directory', async () => {
    const driver = authed((await login('driver@alpha.test')).accessToken);
    const res = await driver.get('/parents');

    expect(res.status).toBe(403);
  });
});
