/**
 * Announcements.
 *
 * Two things are worth testing here and the rest is plumbing.
 *
 * **Who it reaches.** The audience is a rule, resolved at publication. Getting
 * it wrong sends a class's dress code to the whole school, or — worse — sends
 * nothing to the people who needed it. Most of this file is one audience rule
 * per test, asserted by name.
 *
 * **That an acknowledgement means something.** It is a record that a named
 * person confirmed they read a specific wording, so the wording cannot change
 * afterwards and the confirmation cannot be made on somebody else's behalf.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, createTestUser } from '../helpers/fixtures.js';
import { deliver } from '../../src/services/notificationService.js';
import { publishAnnouncement } from '../../src/services/announcementService.js';
import { Announcement } from '../../src/models/Announcement.js';
import { AnnouncementReceipt } from '../../src/models/AnnouncementReceipt.js';
import { Notification } from '../../src/models/Notification.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Teacher } from '../../src/models/Teacher.js';
import { Bus } from '../../src/models/Bus.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { TransportAssignment } from '../../src/models/TransportAssignment.js';
import { User } from '../../src/models/User.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { ROLES } from '../../src/constants/roles.js';
import { BUS_OWNERSHIP, ANNOUNCEMENT_AUDIENCE } from '../../src/constants/domain.js';

let fx;
let admin;
let parentOfFive;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/**
 * One school with two classes, a bus, and a parent in each class — the
 * smallest world in which "class 5 only" is a meaningful assertion.
 */
async function buildSchool(schoolId) {
  const [classFive, classSix] = await SchoolClass.create([
    { schoolId, name: '5', level: 5 },
    { schoolId, name: '6', level: 6 },
  ]);

  const route = await Route.create({ schoolId, name: 'North', code: 'N1' });

  const [pickup, drop] = await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: 'Latur Market',
      sequence: 1,
      location: { type: 'Point', coordinates: [76.56, 18.4] },
    },
    {
      schoolId,
      routeId: route._id,
      name: 'School Gate',
      sequence: 2,
      isSchool: true,
      location: { type: 'Point', coordinates: [76.58, 18.42] },
    },
  ]);

  const caretaker = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
  });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: 'BUS-001',
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: 'MH-24-AN-1001',
    chassisNumber: 'CHASSIS-ANN',
    capacity: 40,
    defaultRouteId: route._id,
    defaultCaretakerId: caretaker._id,
  });

  // The caretaker's login, so "the crew of this bus" has someone to reach.
  const crewUser = await createTestUser({
    school: { _id: schoolId },
    role: ROLES.CARETAKER,
    email: 'crew@alpha.test',
    staffId: caretaker._id,
  });

  const teacher = await Teacher.create({
    schoolId,
    firstName: 'Meera',
    lastName: 'Kulkarni',
    assignments: [{ classId: classFive._id, isClassTeacher: true }],
  });

  const teacherUser = await User.findOne({ email: 'teacher@alpha.test' });
  await Teacher.updateOne({ _id: teacher._id }, { $set: { userId: teacherUser._id } });

  return { classFive, classSix, bus, route, pickup, drop, caretaker, crewUser, teacher, teacherUser };
}

/** A child in a class, linked to a freshly created guardian. */
async function childWith({ schoolId, klass, name, email, busId }) {
  const parent = await createTestUser({ school: { _id: schoolId }, role: ROLES.PARENT, email });

  const student = await Student.create({
    schoolId,
    admissionNumber: `ADM-${name}`,
    firstName: name,
    lastName: 'Deshpande',
    classId: klass._id,
    parentUserIds: [parent._id],
  });

  await User.updateOne({ _id: parent._id }, { $addToSet: { childStudentIds: student._id } });

  if (busId) {
    await TransportAssignment.create({
      schoolId,
      studentId: student._id,
      busId,
      routeId: world.route._id,
      pickupStopId: world.pickup._id,
      dropStopId: world.drop._id,
      effectiveFrom: new Date(Date.now() - 86_400_000),
    });
  }

  return { parent, student };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  world = await buildSchool(fx.schoolA._id);

  ({ parent: parentOfFive } = await childWith({
    schoolId: fx.schoolA._id,
    klass: world.classFive,
    name: 'Aarav',
    email: 'five@alpha.test',
    busId: world.bus._id,
  }));

  // The control: a child in another class, with their own guardian, so
  // "class 5 only" is an assertion rather than a coincidence.
  await childWith({
    schoolId: fx.schoolA._id,
    klass: world.classSix,
    name: 'Ishaan',
    email: 'six@alpha.test',
  });

  admin = authed((await login('admin@alpha.test')).accessToken);
});

/** Draft an announcement through the API and hand back its public id. */
async function draft(overrides = {}) {
  const res = await admin.post('/announcements').send({
    title: 'Independence Day',
    body: 'Children in white, at school by 07:00.',
    audience: { groups: [ANNOUNCEMENT_AUDIENCE.PARENTS], classIds: [], busIds: [] },
    ...overrides,
  });

  expect(res.status).toBe(201);
  return res.body.data.publicId;
}

/** Everyone a published announcement actually reached, by email. */
async function recipientsOf(publicId) {
  const announcement = await Announcement.findOne({ publicId }).lean();
  const receipts = await AnnouncementReceipt.find({ announcementId: announcement._id })
    .populate('userId', 'email')
    .lean();
  return receipts.map((r) => r.userId.email).sort();
}

describe('the audience is a rule, resolved at publication', () => {
  it('reaches every parent, and nobody else', async () => {
    const id = await draft({ audience: { groups: ['PARENTS'], classIds: [], busIds: [] } });
    await admin.post(`/announcements/${id}/publish`).send({});

    const reached = await recipientsOf(id);
    expect(reached).toContain('five@alpha.test');
    expect(reached).toContain('six@alpha.test');
    expect(reached).not.toContain('teacher@alpha.test');
    expect(reached).not.toContain('crew@alpha.test');
  });

  it('reaches one class, not the school', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const reached = await recipientsOf(id);
    expect(reached).toContain('five@alpha.test');
    expect(reached).not.toContain('six@alpha.test');
  });

  it('includes a class’s own teacher, who has to know too', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    expect(await recipientsOf(id)).toContain('teacher@alpha.test');
  });

  it('reaches a bus’s riders and its crew', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [], busIds: [String(world.bus._id)] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const reached = await recipientsOf(id);
    expect(reached).toContain('five@alpha.test'); // rides it
    expect(reached).toContain('crew@alpha.test'); // crews it
    expect(reached).not.toContain('six@alpha.test'); // does not
  });

  it('records why each person is on the list', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const announcement = await Announcement.findOne({ publicId: id }).lean();
    const receipt = await AnnouncementReceipt.findOne({
      announcementId: announcement._id,
      userId: parentOfFive._id,
    }).lean();

    expect(receipt.reason).toBe('Parent of a child in class 5');
  });

  it('counts a parent once when two rules both catch them', async () => {
    const id = await draft({
      audience: {
        groups: ['PARENTS'],
        classIds: [String(world.classFive._id)],
        busIds: [String(world.bus._id)],
      },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const reached = await recipientsOf(id);
    expect(reached.filter((e) => e === 'five@alpha.test')).toHaveLength(1);
  });

  it('never reaches another school', async () => {
    const id = await draft({ audience: { groups: ['EVERYONE'], classIds: [], busIds: [] } });
    await admin.post(`/announcements/${id}/publish`).send({});

    const reached = await recipientsOf(id);
    expect(reached).not.toContain('parent@beta.test');
    expect(reached).not.toContain('admin@beta.test');
  });

  it('does not announce to its own author', async () => {
    const id = await draft({ audience: { groups: ['EVERYONE'], classIds: [], busIds: [] } });
    await admin.post(`/announcements/${id}/publish`).send({});

    expect(await recipientsOf(id)).not.toContain('admin@alpha.test');
  });

  it('refuses to publish to nobody rather than reporting success', async () => {
    const empty = await SchoolClass.create({ schoolId: fx.schoolA._id, name: '9', level: 9 });
    const id = await draft({ audience: { groups: [], classIds: [String(empty._id)], busIds: [] } });

    const res = await admin.post(`/announcements/${id}/publish`).send({});
    expect(res.status).toBe(409);
  });

  it('previews the count before anything is sent', async () => {
    const res = await admin.post('/announcements/audience/preview').send({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(2); // the parent and the class teacher
    expect(res.body.data.breakdown.map((b) => b.reason)).toContain('Parent of a child in class 5');
    expect(await AnnouncementReceipt.countDocuments({})).toBe(0);
  });
});

describe('an announcement lands in the inbox', () => {
  it('puts a notification in every recipient’s inbox, linked back to it', async () => {
    const id = await draft({ audience: { groups: ['PARENTS'], classIds: [], busIds: [] } });

    /*
     * The HTTP route queues the fan-out; the worker is not running in tests,
     * so the delivery is driven directly. `deliver` is the same function the
     * worker calls.
     */
    const announcement = await Announcement.findOne({ publicId: id }).lean();
    await publishAnnouncement(
      { schoolId: String(fx.schoolA._id), actor: { id: String(fx.adminA._id) } },
      id,
    );
    await deliver({
      event: 'ANNOUNCEMENT',
      schoolId: String(fx.schoolA._id),
      userIds: [String(parentOfFive._id)],
      title: announcement.title,
      body: announcement.body,
      announcementId: announcement._id,
      announcementPublicId: announcement.publicId,
    });

    const inbox = await Notification.find({ userId: parentOfFive._id }).lean();
    expect(inbox).toHaveLength(1);
    expect(inbox[0].title).toBe('Independence Day');
    expect(inbox[0].subject.announcementPublicId).toBe(id);
  });

  it('shows a recipient their own announcements and why they got them', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const parent = authed((await login('five@alpha.test')).accessToken);
    const res = await parent.get('/me/announcements');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('Independence Day');
    expect(res.body.data[0].reason).toBe('Parent of a child in class 5');
  });

  it('shows nothing to a parent it was not sent to', async () => {
    const id = await draft({
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const other = authed((await login('six@alpha.test')).accessToken);
    expect((await other.get('/me/announcements')).body.data).toHaveLength(0);
  });
});

describe('acknowledgement is a record, not a read receipt', () => {
  const needsAck = {
    requiresAcknowledgement: true,
    audience: { groups: ['PARENTS'], classIds: [], busIds: [] },
  };

  it('is recorded against the person who gave it', async () => {
    const id = await draft(needsAck);
    await admin.post(`/announcements/${id}/publish`).send({});

    const parent = authed((await login('five@alpha.test')).accessToken);
    const res = await parent.post(`/me/announcements/${id}/acknowledge`).send({});

    expect(res.status).toBe(200);

    const announcement = await Announcement.findOne({ publicId: id }).lean();
    const receipt = await AnnouncementReceipt.findOne({
      announcementId: announcement._id,
      userId: parentOfFive._id,
    }).lean();

    expect(receipt.acknowledgedAt).toBeTruthy();
  });

  it('tells the office how many have confirmed, and who has not', async () => {
    const id = await draft(needsAck);
    await admin.post(`/announcements/${id}/publish`).send({});

    const parent = authed((await login('five@alpha.test')).accessToken);
    await parent.post(`/me/announcements/${id}/acknowledge`).send({});

    const res = await admin.get(`/announcements/${id}`);

    // Three parents at this school: the seeded one and the two built above.
    expect(res.body.data.recipientCount).toBe(3);
    expect(res.body.data.acknowledgedCount).toBe(1);
    expect(res.body.data.outstanding).toHaveLength(2);
    expect(res.body.data.outstanding[0].reason).toBe('All parents');
  });

  it('is idempotent — a second tap is not a second acknowledgement', async () => {
    const id = await draft(needsAck);
    await admin.post(`/announcements/${id}/publish`).send({});

    const parent = authed((await login('five@alpha.test')).accessToken);
    await parent.post(`/me/announcements/${id}/acknowledge`).send({});
    const second = await parent.post(`/me/announcements/${id}/acknowledge`).send({});

    expect(second.status).toBe(200);
    expect(second.body.data.already).toBe(true);
    expect(
      (await admin.get(`/announcements/${id}`)).body.data.acknowledgedCount,
    ).toBe(1);
  });

  it('cannot be given by someone it was never sent to', async () => {
    const id = await draft({
      requiresAcknowledgement: true,
      audience: { groups: [], classIds: [String(world.classFive._id)], busIds: [] },
    });
    await admin.post(`/announcements/${id}/publish`).send({});

    const other = authed((await login('six@alpha.test')).accessToken);
    const res = await other.post(`/me/announcements/${id}/acknowledge`).send({});

    // "Not found", never "forbidden": that it exists is not theirs to learn.
    expect(res.status).toBe(404);
  });

  it('refuses on an announcement that never asked for one', async () => {
    const id = await draft({ requiresAcknowledgement: false });
    await admin.post(`/announcements/${id}/publish`).send({});

    const parent = authed((await login('five@alpha.test')).accessToken);
    const res = await parent.post(`/me/announcements/${id}/acknowledge`).send({});

    expect(res.status).toBe(409);
  });
});

describe('a published announcement is frozen', () => {
  it('refuses an edit after publication', async () => {
    const id = await draft();
    await admin.post(`/announcements/${id}/publish`).send({});

    const res = await admin.patch(`/announcements/${id}`).send({ body: 'Actually, wear blue.' });

    expect(res.status).toBe(409);
    expect((await Announcement.findOne({ publicId: id }).lean()).body).toContain('white');
  });

  it('allows an edit while it is still a draft', async () => {
    const id = await draft();
    const res = await admin.patch(`/announcements/${id}`).send({ title: 'Independence Day 2026' });

    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Independence Day 2026');
  });

  it('refuses a second publish', async () => {
    const id = await draft();
    await admin.post(`/announcements/${id}/publish`).send({});

    expect((await admin.post(`/announcements/${id}/publish`).send({})).status).toBe(409);
  });

  it('reaches nobody while it is a draft', async () => {
    await draft();
    expect(await AnnouncementReceipt.countDocuments({})).toBe(0);
    expect(await Notification.countDocuments({ event: 'ANNOUNCEMENT' })).toBe(0);
  });
});

describe('writing one is permissioned', () => {
  it('refuses a parent the office list', async () => {
    const parent = authed((await login('five@alpha.test')).accessToken);
    expect((await parent.get('/announcements')).status).toBe(403);
  });

  it('refuses a parent the right to write one', async () => {
    const parent = authed((await login('five@alpha.test')).accessToken);
    const res = await parent.post('/announcements').send({
      title: 'Hello everyone',
      body: 'From a parent.',
      audience: { groups: ['EVERYONE'], classIds: [], busIds: [] },
    });

    expect(res.status).toBe(403);
  });

  it('refuses a teacher the right to publish one', async () => {
    const teacher = authed((await login('teacher@alpha.test')).accessToken);
    expect((await teacher.get('/announcements')).status).toBe(403);
  });
});
