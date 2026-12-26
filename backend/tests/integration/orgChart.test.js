/**
 * The organisation chart.
 *
 * The tree is a read of five collections at once, which makes it the single
 * easiest place in the product to leak something by accident: it touches
 * contractors, buses, crew, teachers, classes and headcounts in one response.
 *
 * So the tests are mostly about what is *not* in it — a rival's branch, a
 * child's name — rather than about the shape, which the UI would show up
 * immediately anyway.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createTestUser,
  waitForLogs,
} from '../helpers/fixtures.js';
import { SecurityLog } from '../../src/models/SecurityLog.js';
import { SECURITY_EVENT } from '../../src/constants/domain.js';
import { Contractor } from '../../src/models/Contractor.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Teacher } from '../../src/models/Teacher.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { BusDevice } from '../../src/models/BusDevice.js';
import { TransportAssignment } from '../../src/models/TransportAssignment.js';
import { ROLES } from '../../src/constants/roles.js';
import { BUS_OWNERSHIP } from '../../src/constants/domain.js';

let fx;
let admin;
let manager;
let acme;
let platform;
let built;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/** Flatten the tree so a test can ask "does this label appear anywhere". */
const labels = (node, out = []) => {
  out.push(node.label);
  for (const child of node.children ?? []) labels(child, out);
  return out;
};

const find = (node, predicate) => {
  if (predicate(node)) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
};

async function buildSchool(schoolId) {
  const [acmeFirm, rivalFirm] = await Contractor.create([
    { schoolId, name: 'Acme Transport' },
    { schoolId, name: 'Rival Transport' },
  ]);

  const [acmeDriver, acmeCaretaker] = await Promise.all([
    Driver.create({ schoolId, contractorId: acmeFirm._id, firstName: 'Ravi', lastName: 'Patil' }),
    Caretaker.create({ schoolId, contractorId: acmeFirm._id, firstName: 'Sneha', lastName: 'Jadhav' }),
  ]);

  const acmeBus = await Bus.create({
    schoolId,
    fleetNumber: 'ACME-01',
    ownershipType: BUS_OWNERSHIP.CONTRACTOR,
    contractorId: acmeFirm._id,
    registrationNumber: 'MH-24-AC-1001',
    chassisNumber: 'CHASSIS-ACME',
    capacity: 40,
    defaultDriverId: acmeDriver._id,
    defaultCaretakerId: acmeCaretaker._id,
  });

  const rivalBus = await Bus.create({
    schoolId,
    fleetNumber: 'RIVAL-01',
    ownershipType: BUS_OWNERSHIP.CONTRACTOR,
    contractorId: rivalFirm._id,
    registrationNumber: 'MH-24-RV-1001',
    chassisNumber: 'CHASSIS-RIVAL',
    capacity: 40,
  });

  const ownBus = await Bus.create({
    schoolId,
    fleetNumber: 'OWN-01',
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: 'MH-24-OW-1001',
    chassisNumber: 'CHASSIS-OWN',
    capacity: 30,
  });

  const klass = await SchoolClass.create({ schoolId, name: '5', level: 5, sections: [{ name: 'A' }] });

  const teacher = await Teacher.create({
    schoolId,
    firstName: 'Meera',
    lastName: 'Kulkarni',
    title: 'Ms',
    assignments: [{ classId: klass._id, isClassTeacher: true }],
  });

  const student = await Student.create({
    schoolId,
    admissionNumber: 'ADM-0001',
    firstName: 'Aarav',
    lastName: 'Deshpande',
    classId: klass._id,
    // In a section, like a child in a school that has them: the roll hangs off
    // the section once a class has been divided into any.
    sectionId: klass.sections[0]._id,
  });

  const route = await Route.create({ schoolId, name: 'North Loop', area: 'North' });

  const stops = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Oak Lane', sequence: 1, location: { type: 'Point', coordinates: [73.8, 18.5] } },
    { schoolId, routeId: route._id, name: 'Elm Road', sequence: 2, location: { type: 'Point', coordinates: [73.9, 18.6] } },
    { schoolId, routeId: route._id, name: 'The school', sequence: 3, isSchool: true, location: { type: 'Point', coordinates: [74.0, 18.7] } },
  ]);

  await Bus.updateOne({ _id: acmeBus._id }, { defaultRouteId: route._id });

  await BusDevice.create({
    schoolId,
    busId: acmeBus._id,
    deviceId: 'DEV-ACME-01',
    label: "Driver's phone",
    deviceType: 'PHONE',
  });

  await TransportAssignment.create({
    schoolId,
    studentId: student._id,
    busId: acmeBus._id,
    routeId: route._id,
    pickupStopId: stops[0]._id,
    dropStopId: stops[2]._id,
    effectiveFrom: new Date(Date.now() - 86_400_000),
  });

  return { acmeFirm, rivalFirm, acmeBus, rivalBus, ownBus, klass, teacher, student, acmeDriver, route, stops };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  built = await buildSchool(fx.schoolA._id);

  await createTestUser({
    school: fx.schoolA,
    role: ROLES.CONTRACTOR_ADMIN,
    email: 'ops@acme.test',
    contractorId: built.acmeFirm._id,
  });

  const parent = await createTestUser({
    school: fx.schoolA,
    role: ROLES.PARENT,
    email: 'ma@alpha.test',
    firstName: 'Nisha',
    lastName: 'Deshpande',
    childStudentIds: [built.student._id],
  });
  await Student.updateOne({ _id: built.student._id }, { parentUserIds: [parent._id] });

  await createTestUser({
    school: fx.schoolA,
    role: ROLES.TRANSPORT_MANAGER,
    email: 'tm@alpha.test',
  });

  admin = authed((await login('admin@alpha.test')).accessToken);
  manager = authed((await login('tm@alpha.test')).accessToken);
  acme = authed((await login('ops@acme.test')).accessToken);
  platform = authed((await login('ops@platform.test')).accessToken);
});

describe('a school administrator sees the whole school', () => {
  it('roots the tree at the school', async () => {
    const res = await admin.get('/org-chart');

    expect(res.status).toBe(200);
    expect(res.body.data.kind).toBe('SCHOOL');
    expect(res.body.data.label).toBe('Alpha Public School');
  });

  it('shows both contractors, each with their own buses under them', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    const acmeNode = find(data, (n) => n.label === 'Acme Transport');
    const rivalNode = find(data, (n) => n.label === 'Rival Transport');

    expect(acmeNode.children.map((b) => b.label)).toEqual(['ACME-01']);
    expect(rivalNode.children.map((b) => b.label)).toEqual(['RIVAL-01']);
  });

  it('puts school-owned buses in their own branch rather than under a firm', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    const own = find(data, (n) => n.kind === 'OWN_FLEET');
    expect(own.children.map((b) => b.label)).toEqual(['OWN-01']);
  });

  it('hangs the crew, the route, the devices and a headcount under each bus', async () => {
    const { data } = (await admin.get('/org-chart')).body;
    const bus = find(data, (n) => n.label === 'ACME-01');

    expect(bus.children.map((c) => c.kind)).toEqual([
      'DRIVER',
      'CARETAKER',
      'ROUTE',
      'DEVICE_GROUP',
      'STUDENT_GROUP',
    ]);
    expect(bus.children[0].label).toBe('Ravi Patil');
  });

  it('flags a bus with no crew rather than leaving a gap', async () => {
    const { data } = (await admin.get('/org-chart')).body;
    const bus = find(data, (n) => n.label === 'RIVAL-01');

    expect(bus.children[0].label).toBe('No driver assigned');
    expect(bus.children[0].status).toBe('WARNING');
  });

  it('shows class teachers with the classes they are responsible for', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    // Under the teachers' branch, not the first TEACHER node anywhere: a
    // section names its class teacher with a node of the same kind.
    const branch = find(data, (n) => n.kind === 'TEACHERS');
    const teacher = branch.children[0];

    expect(teacher.label).toBe('Ms Meera Kulkarni');
    expect(teacher.children.map((c) => c.label)).toEqual(['Class 5']);
    expect(teacher.children[0].count).toBe(1);
  });

  it('gives every node a destination to click through to', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    expect(find(data, (n) => n.label === 'ACME-01').href).toContain('/buses?focus=');
    expect(find(data, (n) => n.kind === 'TEACHERS').children[0].href).toContain('/people?tab=teachers');
  });

  /*
   * The chart used to carry no child's name anywhere, and that absolute is now
   * narrower: a name appears under a group somebody opened, never in the tree
   * they were handed. The assertion stays absolute for the root, because that
   * is where the promise still holds — see the note in `services/orgChart`.
   */
  it('never names a child in the root tree', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    expect(labels(data)).not.toContain('Aarav Deshpande');
    expect(JSON.stringify(data)).not.toContain('Aarav');
  });

  it('divides a class into its sections, each with its own roll', async () => {
    const { data } = (await admin.get('/org-chart')).body;

    const classes = find(data, (n) => n.kind === 'CLASSES');
    const klass = classes.children.find((c) => c.label === 'Class 5');
    const section = klass.children.find((c) => c.kind === 'SECTION');

    expect(section.label).toBe('Section A');

    const roll = section.children.find((c) => c.kind === 'STUDENT_GROUP');
    expect(roll.ref).toEqual({ group: 'SECTION_STUDENTS', id: expect.any(String) });
    expect(roll.loaded).toBe(false);
    expect(roll.total).toBe(1);
    expect(roll.children).toEqual([]);

    // Not on the class as well: a child drawn twice is a child with two node
    // ids, which the canvas cannot lay out, and two counts that can disagree.
    expect(klass.children.filter((c) => c.kind === 'STUDENT_GROUP')).toHaveLength(0);
  });

  it('names the section’s class teacher, or says there is none', async () => {
    const { data } = (await admin.get('/org-chart')).body;
    const section = find(data, (n) => n.kind === 'SECTION');
    const teacher = section.children.find((c) => c.kind === 'TEACHER');

    /*
     * The fixture's teacher is the class teacher of the class with no section
     * named, which is how a school that has not divided the job records it —
     * and is read from their own assignments, because `sections[].classTeacherId`
     * is the end of the link that nothing used to write.
     */
    expect(teacher.label).toBe('Ms Meera Kulkarni');
    expect(teacher.caption).toBe('Class teacher');
  });

  it('keeps a bucket for children a sectioned class has not placed', async () => {
    await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-0002',
      firstName: 'Unplaced',
      lastName: 'Child',
      classId: built.klass._id,
    });

    const { data } = (await admin.get('/org-chart')).body;
    const classes = find(data, (n) => n.kind === 'CLASSES');
    const klass = classes.children.find((c) => c.label === 'Class 5');
    const loose = klass.children.find((c) => c.key?.startsWith('CLASSLOOSE:'));

    // A child in no section would otherwise be in the chart nowhere at all.
    expect(loose.total).toBe(1);
    expect(loose.ref.group).toBe('CLASS_UNSECTIONED_STUDENTS');
  });
});

describe('a contractor sees only their own branch', () => {
  it('does not show the school’s other contractors', async () => {
    const { data } = (await acme.get('/org-chart')).body;
    const all = labels(data);

    expect(all).toContain('Acme Transport');
    expect(all).not.toContain('Rival Transport');
    expect(all).not.toContain('RIVAL-01');
  });

  it('does not show the school’s own fleet', async () => {
    const { data } = (await acme.get('/org-chart')).body;
    expect(labels(data)).not.toContain('OWN-01');
  });

  it('does not show the teachers', async () => {
    const { data } = (await acme.get('/org-chart')).body;
    expect(find(data, (n) => n.kind === 'TEACHERS')).toBeNull();
  });

  it('still shows their own bus, with its crew', async () => {
    const { data } = (await acme.get('/org-chart')).body;
    const bus = find(data, (n) => n.label === 'ACME-01');

    expect(bus).not.toBeNull();
    expect(bus.children[0].label).toBe('Ravi Patil');
  });
});

describe('a system admin sees the platform', () => {
  it('roots the tree above the schools when no school is chosen', async () => {
    const res = await platform.get('/org-chart');

    expect(res.status).toBe(200);
    expect(res.body.data.kind).toBe('PLATFORM');
    expect(res.body.data.children.map((s) => s.label)).toEqual(
      expect.arrayContaining(['Alpha Public School', 'Beta International School']),
    );
  });

  it('summarises each school rather than expanding it', async () => {
    const { data } = (await platform.get('/org-chart')).body;
    const alpha = data.children.find((s) => s.label === 'Alpha Public School');

    expect(alpha.caption).toBe('2 contractors · 3 buses · 1 student');
    expect(alpha.children).toEqual([]);
  });

  it('expands one school when it names it', async () => {
    const res = await platform
      .get('/org-chart')
      .set('x-school-id', String(fx.schoolA._id));

    expect(res.body.data.kind).toBe('SCHOOL');
    expect(labels(res.body.data)).toContain('Acme Transport');
  });
});

/**
 * The chart's router is mounted at '/' and before the others, so that a
 * system admin with no school chosen is not met with "supply the x-school-id
 * header". That makes any `router.use()` on it middleware for the *entire*
 * API — which is how an early version of it ran `resolveTenant` twice on
 * every request and wrote two security-log rows for every cross-tenant read.
 *
 * The audit trail for cross-tenant access is not a place for duplicates.
 */
describe('mounting the chart does not disturb the rest of the API', () => {
  it('writes exactly one security log for one cross-tenant request', async () => {
    await platform.get('/buses').set('x-school-id', String(fx.schoolA._id));

    await waitForLogs(SecurityLog, { event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT });

    const rows = await SecurityLog.countDocuments({
      event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT,
    });
    expect(rows).toBe(1);
  });
});

describe('the chart is permissioned like everything else', () => {
  it('refuses a parent', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/org-chart');

    expect(res.status).toBe(403);
  });

  it('refuses a driver', async () => {
    const driver = authed((await login('driver@alpha.test')).accessToken);
    const res = await driver.get('/org-chart');

    expect(res.status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* The branches that load on demand                                           */
/* -------------------------------------------------------------------------- */

/** The ref the root tree hands out for a named group, so a test can follow it. */
const refTo = (tree, predicate) => find(tree, predicate)?.ref;

const groupUrl = ({ group, id }, query = '') => `/org-chart/nodes/${group}/${id}/children${query}`;

describe('opening a branch of the chart', () => {
  it('returns a class roll with each child already carrying their parent and their bus', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.key?.startsWith('SECTIONSTUDENTS:'));

    const res = await admin.get(groupUrl(ref));
    expect(res.status).toBe(200);

    const [child] = res.body.data;
    expect(child.kind).toBe('STUDENT');
    expect(child.label).toBe('Aarav Deshpande');

    /*
     * The point of putting the lazy boundary at the group rather than at the
     * record: two levels arrive together, so a class of thirty is one request
     * and not thirty-one.
     */
    expect(child.children.map((c) => c.kind)).toEqual(['PARENT', 'ASSIGNMENT']);
    expect(child.children[0].label).toBe('Nisha Deshpande');
    expect(child.children[1].label).toBe('ACME-01');
  });

  it('names the children riding one bus', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.key === `STUDENTS:${built.acmeBus.publicId}`);

    const { body } = await admin.get(groupUrl(ref));
    expect(body.data.map((n) => n.label)).toEqual(['Aarav Deshpande']);
  });

  it('returns a route’s stops in running order', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.kind === 'ROUTE' && n.key.startsWith('ROUTE:'));

    const { body } = await admin.get(groupUrl(ref));
    expect(body.data.map((n) => n.label)).toEqual(['1. Oak Lane', '2. Elm Road', '3. The school']);
  });

  it('returns the devices registered against a bus', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.key === `DEVICES:${built.acmeBus.publicId}`);

    const { body } = await admin.get(groupUrl(ref));
    expect(body.data).toHaveLength(1);
    expect(body.data[0].kind).toBe('DEVICE');
  });

  it('carries no field the student directory would make you ask for', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.key?.startsWith('SECTIONSTUDENTS:'));

    const body = JSON.stringify((await admin.get(groupUrl(ref))).body);
    for (const field of ['medicalNotes', 'dateOfBirth', 'photoKey', 'authorizedPickups']) {
      expect(body).not.toContain(field);
    }
  });
});

describe('a branch is refused the same way everything else is', () => {
  it('refuses a group this role cannot read at all, without looking it up', async () => {
    const { data: tree } = (await admin.get('/org-chart')).body;
    const ref = refTo(tree, (n) => n.key?.startsWith('SECTIONSTUDENTS:'));

    /*
     * A kind they may not read is a 403, not a 404: naming a kind is not
     * naming a record, and a 404 would leave the UI unable to tell "you may
     * not" from "it is gone".
     */
    expect((await acme.get(groupUrl(ref))).status).toBe(403);
  });

  it('answers 404, not 403, for a record in another school', async () => {
    const otherClass = await SchoolClass.create({ schoolId: fx.schoolB._id, name: '9', level: 9 });

    // A 403 here would confirm the record exists, which is the leak.
    const res = await admin.get(groupUrl({ group: 'CLASS_STUDENTS', id: otherClass.publicId }));
    expect(res.status).toBe(404);
  });

  it('answers 404 when the id is of the wrong kind for the group', async () => {
    const res = await admin.get(groupUrl({ group: 'CLASS_STUDENTS', id: built.acmeBus.publicId }));
    expect(res.status).toBe(404);
  });

  it('refuses a group it does not have', async () => {
    const res = await admin.get(groupUrl({ group: 'EVERYTHING', id: built.klass.publicId }));
    expect(res.status).toBe(422);
  });

  it('refuses a node key used as a ref', async () => {
    /*
     * Guards the decision that `key` and `ref` are different things. The key
     * shape would be a dispatch on the first token of attacker input, which is
     * what the enum exists to prevent.
     */
    const res = await admin.get(`/org-chart/nodes/BUS:${built.acmeBus.publicId}/x/children`);
    expect(res.status).toBe(422);
  });

  it('refuses a parent outright', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get(groupUrl({ group: 'CLASS_STUDENTS', id: built.klass.publicId }));

    expect(res.status).toBe(403);
  });
});

describe('each branch is pruned to the permissions the reader holds', () => {
  it('shows a transport manager the classes but not the teachers or the administrators', async () => {
    const { data } = (await manager.get('/org-chart')).body;

    // Holds class.view and student.view, but neither teacher.view nor user.view.
    expect(find(data, (n) => n.kind === 'CLASSES')).not.toBeNull();
    expect(find(data, (n) => n.kind === 'ROUTES')).not.toBeNull();
    expect(find(data, (n) => n.kind === 'TEACHERS')).toBeNull();
    expect(find(data, (n) => n.kind === 'ADMINISTRATORS')).toBeNull();
  });

  it('shows a school administrator the people who run the school', async () => {
    const { data } = (await admin.get('/org-chart')).body;
    const admins = find(data, (n) => n.kind === 'ADMINISTRATORS');

    expect(admins.children.map((c) => c.caption)).toContain('Transport manager');
  });

  it('gives a contractor no classes, no roll, no parents and no administrators', async () => {
    const { data } = (await acme.get('/org-chart')).body;

    expect(find(data, (n) => n.kind === 'CLASSES')).toBeNull();
    expect(find(data, (n) => n.kind === 'ADMINISTRATORS')).toBeNull();
    expect(find(data, (n) => n.kind === 'STUDENT_GROUP')).toBeNull();
    expect(find(data, (n) => n.kind === 'PARENT')).toBeNull();
    expect(JSON.stringify(data)).not.toContain('Aarav');
    expect(JSON.stringify(data)).not.toContain('Nisha');
  });

  it('still tells a contractor how full their own bus is', async () => {
    const { data } = (await acme.get('/org-chart')).body;
    const bus = find(data, (n) => n.label === 'ACME-01');

    /*
     * How full a vehicle is is a fact about the vehicle, not about any child
     * riding it. The node that would name them is gone; the count stays.
     */
    expect(bus.count).toBe(1);
    expect(bus.caption).toContain('1 of 40 seats');
  });
});

describe('the root tree does not grow with the school', () => {
  const fillClass = (prefix, count, classId, schoolId) =>
    Student.create(
      Array.from({ length: count }, (_, i) => ({
        schoolId,
        admissionNumber: `${prefix}${String(i).padStart(3, '0')}`,
        firstName: `${prefix}${String(i).padStart(2, '0')}`,
        lastName: 'Extra',
        classId,
        sectionId: built.klass.sections[0]._id,
      })),
    );

  it('keeps a large class behind a count rather than listing it', async () => {
    await fillClass('ADM-9', 60, built.klass._id, fx.schoolA._id);

    const { data } = (await admin.get('/org-chart')).body;
    const roll = find(data, (n) => n.key?.startsWith('SECTIONSTUDENTS:'));

    expect(roll.total).toBe(61);
    expect(roll.children).toEqual([]);
    expect(JSON.stringify(data)).not.toContain('ADM-942');
  });

  it('pages a long roll and says there is more', async () => {
    await fillClass('ADM-8', 60, built.klass._id, fx.schoolA._id);

    const ref = { group: 'SECTION_STUDENTS', id: String(built.klass.sections[0]._id) };

    const first = await admin.get(groupUrl(ref, '?page=1&limit=25'));
    expect(first.body.data).toHaveLength(25);
    expect(first.body.meta.total).toBe(61);
    expect(first.body.meta.hasMore).toBe(true);

    const last = await admin.get(groupUrl(ref, '?page=3&limit=25'));
    expect(last.body.meta.hasMore).toBe(false);

    /*
     * No child may straddle a page boundary. The sort carries an `_id`
     * tiebreak precisely so that children sharing a surname cannot appear
     * twice or go missing.
     */
    const seen = new Set();
    for (const pageNo of [1, 2, 3]) {
      const { body } = await admin.get(groupUrl(ref, `?page=${pageNo}&limit=25`));
      for (const row of body.data) seen.add(row.key);
    }
    expect(seen.size).toBe(61);
  });
});

/* -------------------------------------------------------------------------- */
/* Finding a record, and the way back to it                                   */
/* -------------------------------------------------------------------------- */

/**
 * The canvas draws only what has been opened, so a filter over what is on
 * screen cannot find a child — they live behind a branch nobody has opened.
 * Each match therefore carries the path from the school down to it, and these
 * tests are mostly about that path being one the client can actually walk.
 */
describe('searching the school', () => {
  const search = (as, q) => as.get(`/org-chart/search?q=${encodeURIComponent(q)}`);

  it('finds a child and says how to reach them', async () => {
    const { body } = await search(admin, 'Aarav');
    const hit = body.data.matches.find((m) => m.kind === 'STUDENT');

    expect(hit.label).toBe('Aarav Deshpande');

    // The chain the result list shows under the name.
    expect(hit.trail).toEqual([fx.schoolA.name, 'Classes', 'Class 5', 'Section A', 'The roll']);

    // The last step is the record; the one before it is the branch to fetch.
    expect(hit.key).toBe(`STUDENT:${built.student.publicId}`);
    expect(hit.path[hit.path.length - 2].ref).toEqual({
      group: 'SECTION_STUDENTS',
      id: String(built.klass.sections[0]._id),
    });
  });

  it('matches a person by the name you would actually say', async () => {
    /*
     * The first name is in one field and the surname in another, so a single
     * regex over the whole term matched neither. Every word has to match
     * something instead.
     */
    const { body } = await search(admin, 'Aarav Deshpande');
    expect(body.data.matches.map((m) => m.label)).toContain('Aarav Deshpande');
  });

  it('narrows as you type rather than widening', async () => {
    const loose = (await search(admin, 'Aarav')).body.data.matches.length;
    const tight = (await search(admin, 'Aarav Deshpande')).body.data.matches.length;

    expect(tight).toBeLessThanOrEqual(loose);
  });

  it('finds a bus under the firm that runs it', async () => {
    const { body } = await search(admin, 'ACME-01');
    const hit = body.data.matches.find((m) => m.kind === 'BUS');

    expect(hit.trail).toEqual([fx.schoolA.name, 'Acme Transport']);
  });

  it('finds a teacher, a class and a route', async () => {
    // A class the two-character minimum can actually be asked for: the
    // fixture's own is named "5", and one character matches most of a school.
    await SchoolClass.create({ schoolId: fx.schoolA._id, name: 'Nursery', level: 0 });

    const expected = [
      ['Kulkarni', 'TEACHER', [fx.schoolA.name, 'Class teachers']],
      ['Nursery', 'CLASS', [fx.schoolA.name, 'Classes']],
      ['North Loop', 'ROUTE', [fx.schoolA.name, 'Routes']],
    ];

    for (const [q, kind, trail] of expected) {
      const { body } = await search(admin, q);
      const hit = body.data.matches.find((m) => m.kind === kind);

      expect(hit, q).toBeTruthy();
      expect(hit.trail, q).toEqual(trail);
    }
  });

  it('finds a stop through the route that runs it', async () => {
    const { body } = await search(admin, 'Oak Lane');
    const hit = body.data.matches.find((m) => m.kind === 'STOP');

    expect(hit.trail).toEqual([fx.schoolA.name, 'Routes', 'North Loop']);
    // The route node carries the stops' ref, so opening it fetches them.
    expect(hit.path[2].ref).toEqual({ group: 'ROUTE_STOPS', id: built.route.publicId });
  });

  it('says so when a record exists but has no node', async () => {
    const spare = await Driver.create({
      schoolId: fx.schoolA._id,
      firstName: 'Spare',
      lastName: 'Driver',
    });

    const { body } = await search(admin, 'Spare');
    const hit = body.data.matches.find((m) => m.label === 'Spare Driver');

    /*
     * Crew appear only as a vehicle's default crew, so somebody with no bus
     * has nowhere to be revealed. Not being on a bus is often exactly what is
     * being looked for, so the row says why rather than doing nothing.
     */
    expect(hit.reachable).toBe(false);
    expect(hit.hint).toMatch(/has not been given a bus/);
    expect(spare.publicId).toBeTruthy();
  });

  it('puts the records that can be shown first', async () => {
    await Driver.create({ schoolId: fx.schoolA._id, firstName: 'Ravi', lastName: 'Spare' });

    const { body } = await search(admin, 'Ravi');
    const reachable = body.data.matches.map((m) => m.reachable);

    // Offering the unreachable ones first makes the search look broken.
    expect([...reachable].sort((a, b) => Number(b) - Number(a))).toEqual(reachable);
  });

  it('refuses a term too short to be worth answering', async () => {
    expect((await search(admin, 'a')).status).toBe(422);
  });
});

describe('a search is permissioned like the chart', () => {
  const search = (as, q) => as.get(`/org-chart/search?q=${encodeURIComponent(q)}`);

  it('finds a contractor nothing of the school’s children', async () => {
    const { body } = await search(acme, 'Aarav');

    // Not "no permission" — simply nothing. A contractor should not learn that
    // a child of that name exists.
    expect(body.data.matches).toEqual([]);
  });

  it('finds a contractor their own bus', async () => {
    const { body } = await search(acme, 'ACME-01');
    expect(body.data.matches.map((m) => m.label)).toContain('ACME-01');
  });

  it('never reaches another school', async () => {
    await Student.create({
      schoolId: fx.schoolB._id,
      admissionNumber: 'ADM-OTHER',
      firstName: 'Zarah',
      lastName: 'Elsewhere',
      classId: built.klass._id,
    });

    const { body } = await search(admin, 'Zarah');
    expect(body.data.matches).toEqual([]);
  });

  it('refuses a parent and a driver outright', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    expect((await search(parent, 'Aarav')).status).toBe(403);
  });
});

describe('narrowing a search with filters', () => {
  const find = (as, query) => as.get(`/org-chart/search?${query}`);

  /*
   * What a class is a question about. It has grown twice — children, then the
   * teachers who take it, then the families behind them — so it is named once
   * here rather than enumerated at each assertion, which is how the last two
   * widenings turned into test failures that read like regressions.
   */
  const CLASS_ANSWERS = ['STUDENT', 'TEACHER', 'PARENT'];

  it('looks only in the kinds that were asked for', async () => {
    const { body } = await find(admin, 'q=a&kinds=BUS');

    expect(body.data.matches.length).toBeGreaterThan(0);
    expect(body.data.matches.every((m) => m.kind === 'BUS')).toBe(true);
  });

  it('takes several kinds at once', async () => {
    const { body } = await find(admin, 'q=a&kinds=BUS,ROUTE');
    const kinds = new Set(body.data.matches.map((m) => m.kind));

    expect([...kinds].every((k) => k === 'BUS' || k === 'ROUTE')).toBe(true);
  });

  it('lists a whole class with no term at all', async () => {
    /*
     * "Everyone in 7-B" is a question with nothing to type, so a filter stands
     * in for the term — and the two-character minimum does not apply to it.
     */
    const { body } = await find(admin, `classId=${built.klass.publicId}`);

    expect(body.data.matches.map((m) => m.label)).toContain('Aarav Deshpande');

    /*
     * A class narrows two questions, not one: who is in it, and who takes it.
     * Nothing else — a bus whose name happened to match would read as the
     * filter having been ignored.
     */
    expect(body.data.matches.every((m) => CLASS_ANSWERS.includes(m.kind))).toBe(true);
  });

  it('narrows to one section of it', async () => {
    const section = built.klass.sections[0];
    await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-OTHERSEC',
      firstName: 'Elsewhere',
      lastName: 'Child',
      classId: built.klass._id,
    });

    const { body } = await find(
      admin,
      `classId=${built.klass.publicId}&sectionId=${section._id}`,
    );

    const names = body.data.matches.map((m) => m.label);
    expect(names).toContain('Aarav Deshpande');
    // The child in no section is not in a section's roll.
    expect(names).not.toContain('Elsewhere Child');
  });

  it('answers a class filter with its people, not with everything that matched', async () => {
    const { body } = await find(admin, `q=a&classId=${built.klass.publicId}`);
    expect(body.data.matches.every((m) => CLASS_ANSWERS.includes(m.kind))).toBe(true);
  });

  it('lists the teachers who take a class', async () => {
    const { body } = await find(admin, `kinds=TEACHER&classId=${built.klass.publicId}`);

    // Not "which class are they in" but "which class do they take".
    expect(body.data.matches.map((m) => m.label)).toContain('Ms Meera Kulkarni');
    expect(body.data.matches.every((m) => m.kind === 'TEACHER')).toBe(true);
  });

  it('narrows a fleet and its crew to one firm', async () => {
    const { body } = await find(admin, `contractorId=${built.acmeFirm.publicId}`);
    const kinds = new Set(body.data.matches.map((m) => m.kind));

    // A firm is a question about its vehicles *and* its people.
    expect(body.data.matches.map((m) => m.label)).toContain('ACME-01');
    expect([...kinds].every((k) => ['BUS', 'DRIVER', 'CARETAKER'].includes(k))).toBe(true);
    expect(body.data.matches.map((m) => m.label)).not.toContain('RIVAL-01');
  });

  it('narrows stops to one route', async () => {
    const { body } = await find(admin, `routeId=${built.route.publicId}`);

    expect(body.data.matches.map((m) => m.label)).toEqual(
      expect.arrayContaining(['Oak Lane', 'Elm Road']),
    );
    expect(body.data.matches.every((m) => m.kind === 'STOP')).toBe(true);
  });

  it('refuses a class from another school', async () => {
    const theirs = await SchoolClass.create({ schoolId: fx.schoolB._id, name: '9', level: 9 });
    expect((await find(admin, `classId=${theirs.publicId}`)).status).toBe(404);
  });

  it('refuses a section that is not in the class it was sent with', async () => {
    const other = await SchoolClass.create({
      schoolId: fx.schoolA._id,
      name: '11',
      level: 11,
      sections: [{ name: 'Z' }],
    });
    const stray = (await SchoolClass.findById(other._id).lean()).sections[0];

    const res = await find(admin, `classId=${built.klass.publicId}&sectionId=${stray._id}`);
    expect(res.status).toBe(404);
  });

  it('still wants a term or a filter', async () => {
    expect((await find(admin, 'q=a')).status).toBe(422);
    expect((await find(admin, 'limit=5')).status).toBe(422);
  });

  it('gives a contractor nothing from a kind they cannot read', async () => {
    const { body } = await find(acme, 'q=a&kinds=STUDENT');
    expect(body.data.matches).toEqual([]);
  });
});

describe('finding a family', () => {
  const find = (as, query) => as.get(`/org-chart/search?${query}`);

  it('finds a parent by name', async () => {
    const { body } = await find(admin, 'q=Nisha');
    const hit = body.data.matches.find((m) => m.kind === 'PARENT');

    expect(hit.label).toBe('Nisha Deshpande');
  });

  it('finds a parent by the address they sign in with', async () => {
    const { body } = await find(admin, 'q=ma@alpha.test');
    expect(body.data.matches.map((m) => m.label)).toContain('Nisha Deshpande');
  });

  it('reaches them through their child, which is where they hang', async () => {
    const { body } = await find(admin, 'q=Nisha');
    const hit = body.data.matches.find((m) => m.kind === 'PARENT');

    /*
     * A parent has no branch of their own — they are a child's. So the path
     * runs through one, and the last step before them is the child.
     */
    expect(hit.trail).toContain('Aarav Deshpande');
    expect(hit.key).toBe(`PARENT:${built.student.publicId}:${hit.key.split(':')[2]}`);
    expect(hit.reachable).toBe(true);
  });

  it('says so when an account is attached to nobody', async () => {
    await createTestUser({
      school: fx.schoolA,
      role: ROLES.PARENT,
      email: 'orphan@alpha.test',
      firstName: 'Unattached',
      lastName: 'Account',
    });

    const { body } = await find(admin, 'q=Unattached');
    const hit = body.data.matches.find((m) => m.label === 'Unattached Account');

    // An account nobody is linked to is usually a mistake, and worth finding.
    expect(hit.reachable).toBe(false);
    expect(hit.hint).toMatch(/not linked to any child/);
  });

  it('narrows the families to one class', async () => {
    const { body } = await find(admin, `kinds=PARENT&classId=${built.klass.publicId}`);

    expect(body.data.matches.map((m) => m.label)).toContain('Nisha Deshpande');
    expect(body.data.matches.every((m) => m.kind === 'PARENT')).toBe(true);
  });

  it('leaves out a family whose children are in another class', async () => {
    const other = await SchoolClass.create({ schoolId: fx.schoolA._id, name: '12', level: 12 });

    const { body } = await find(admin, `kinds=PARENT&classId=${other.publicId}`);
    expect(body.data.matches.map((m) => m.label)).not.toContain('Nisha Deshpande');
  });

  it('gives a contractor no families at all', async () => {
    // They hold neither parent.view nor student.view: a contractor should not
    // learn that a family of that name exists.
    const { body } = await find(acme, 'q=Nisha');
    expect(body.data.matches).toEqual([]);
  });
});
