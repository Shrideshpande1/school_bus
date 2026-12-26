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
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  models,
  waitForLogs,
} from '../helpers/fixtures.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { User } from '../../src/models/User.js';
import { Driver } from '../../src/models/Driver.js';
import { SECURITY_EVENT } from '../../src/constants/domain.js';

let fx;
let adminA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  adminA = authed((await login('admin@alpha.test')).accessToken);
});

/**
 * A class and a student, linked to a parent, in one school.
 *
 * The class is found or created: `{ schoolId, name, academicYear }` is unique,
 * so two children in the same school share one.
 */
async function linkChild({ school, parent, firstName }) {
  const klass =
    (await SchoolClass.findOne({ schoolId: school._id, name: 'Grade 4' })) ??
    (await SchoolClass.create({ schoolId: school._id, name: 'Grade 4', level: 4 }));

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

/**
 * A child's movements are the most sensitive thing a parent can ask for, and
 * the guard that protects the student *record* was not on the route that
 * returns where that child has been.
 *
 * `/students/:id/attendance` admits `child.transport.view`, which every
 * parent holds, and `studentHistory` scopes on `schoolId` alone — so any
 * parent could walk ids and read every boarding, stop, bus and timestamp for
 * every child in the school. `CLAUDE.md`: *never expose a parent to
 * buses/students outside their authorized relationships.*
 */
describe('GET /students/:id/attendance — whose child is it', () => {
  it('gives a parent their own child’s history', async () => {
    const mine = await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });
    const parent = authed((await login('parent@alpha.test')).accessToken);

    const res = await parent.get(`/students/${mine._id}/attendance`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('refuses another family’s child in the same school', async () => {
    const theirs = await linkChild({
      school: fx.schoolA,
      parent: fx.adminA,
      firstName: 'Someone',
    });
    await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });

    const parent = authed((await login('parent@alpha.test')).accessToken);

    const res = await parent.get(`/students/${theirs._id}/attendance`);

    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  it('records the attempt as a relationship denial, not a plain 403', async () => {
    const theirs = await linkChild({
      school: fx.schoolA,
      parent: fx.adminA,
      firstName: 'Someone',
    });
    await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });

    const parent = authed((await login('parent@alpha.test')).accessToken);
    await parent.get(`/students/${theirs._id}/attendance`);

    const logs = await waitForLogs(models.SecurityLog, {
      event: SECURITY_EVENT.RELATIONSHIP_DENIED,
    });

    expect(logs.length).toBeGreaterThan(0);
  });

  it('still lets school staff read any child in their own school', async () => {
    const child = await linkChild({ school: fx.schoolA, parent: fx.parentA, firstName: 'Anya' });

    expect((await adminA.get(`/students/${child._id}/attendance`)).status).toBe(200);
  });
});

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

/**
 * Table filters.
 *
 * Every list screen grew a filter control, and a filter the server quietly
 * ignores is worse than none: the table says it is narrowed, the rows say
 * otherwise, and the person believes the table. So these assert the narrowing
 * actually happened rather than that the request succeeded.
 */
describe('narrowing a directory', () => {
  beforeEach(async () => {
    await Driver.create([
      {
        schoolId: fx.schoolA._id,
        firstName: 'Active',
        lastName: 'Driver',
        phone: '+919000000001',
        employmentType: 'SCHOOL',
        isActive: true,
      },
      {
        schoolId: fx.schoolA._id,
        firstName: 'Retired',
        lastName: 'Driver',
        phone: '+919000000002',
        employmentType: 'CONTRACTOR',
        isActive: false,
      },
    ]);
  });

  it('lists everyone when nothing is asked for', async () => {
    const res = await adminA.get('/drivers');
    expect(res.body.data).toHaveLength(2);
  });

  /** The half that `z.coerce.boolean()` got wrong: any non-empty string is true. */
  it('narrows to the inactive ones, not the active ones', async () => {
    const res = await adminA.get('/drivers?isActive=false');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstName).toBe('Retired');
  });

  it('narrows to the active ones', async () => {
    const res = await adminA.get('/drivers?isActive=true');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstName).toBe('Active');
  });

  it('narrows by who employs them', async () => {
    const res = await adminA.get('/drivers?employmentType=CONTRACTOR');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstName).toBe('Retired');
  });

  it('refuses a filter value outside the enum rather than ignoring it', async () => {
    expect((await adminA.get('/drivers?employmentType=NONSENSE')).status).toBe(422);
  });

  /** A filter must never be a way around the tenant boundary. */
  it('still cannot reach another school', async () => {
    const adminB = authed((await login('admin@beta.test')).accessToken);
    expect((await adminB.get('/drivers?isActive=false')).body.data).toHaveLength(0);
  });
});
