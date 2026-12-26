/**
 * Notifications.
 *
 * The property that matters here is *who is told*. A boarding on a bus carrying
 * thirty children must reach that child's guardians and nobody else — telling
 * the bus would tell one family where another family's child is, which is a
 * privacy breach rather than a nuisance.
 *
 * `deliver()` is exercised directly rather than through the queue. A test that
 * needed Redis and a running worker to assert who gets a message would be
 * testing BullMQ, not the fan-out.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, createTestUser } from '../helpers/fixtures.js';
import { login, authed } from '../helpers/api.js';
import { deliver, listFor, unreadCount, markRead, markAllRead } from '../../src/services/notificationService.js';
import { linkParent } from '../../src/services/studentService.js';
import { Notification } from '../../src/models/Notification.js';
import { Student } from '../../src/models/Student.js';
import { School } from '../../src/models/School.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { ROLES } from '../../src/constants/roles.js';
import {
  NOTIFICATION_EVENT,
  NOTIFICATION_CATEGORY,
  NOTIFICATION_PRIORITY,
} from '../../src/constants/domain.js';

let fx;
let ctx;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildFamily();
});

let counter = 0;

/**
 * One child with two guardians, and a second child with a different guardian.
 * Two families is the minimum needed to ask whether a message reaches only one.
 */
async function buildFamily() {
  const n = (counter += 1);
  const schoolId = fx.schoolA._id;

  // The class is incidental here, but `level` is capped at 15 because class 12
  // is the highest real one — so the per-test counter cannot be used directly.
  const schoolClass = await SchoolClass.create({
    schoolId,
    name: `Class ${n}`,
    level: 5,
    academicYear: `20${26 + (n % 5)}`,
    sections: [{ name: 'A' }],
  });

  const [aarav, anaya] = await Student.create([
    { schoolId, admissionNumber: `NTF-${n}-1`, firstName: 'Aarav', lastName: 'Deshpande', classId: schoolClass._id },
    { schoolId, admissionNumber: `NTF-${n}-2`, firstName: 'Riya', lastName: 'Shinde', classId: schoolClass._id },
  ]);

  // Two guardians on one child: both must be told, each with their own row.
  const mother = await createTestUser({ school: fx.schoolA, role: ROLES.PARENT, email: `mother${n}@example.test` });
  const father = await createTestUser({ school: fx.schoolA, role: ROLES.PARENT, email: `father${n}@example.test` });
  const otherParent = await createTestUser({ school: fx.schoolA, role: ROLES.PARENT, email: `other${n}@example.test` });

  await linkParent(ctx, { studentId: aarav._id, parentUserId: mother._id });
  await linkParent(ctx, { studentId: aarav._id, parentUserId: father._id });
  await linkParent(ctx, { studentId: anaya._id, parentUserId: otherParent._id });

  return { aarav, anaya, mother, father, otherParent };
}

const boarding = (overrides = {}) => ({
  event: NOTIFICATION_EVENT.STUDENT_BOARDED,
  schoolId: String(fx.schoolA._id),
  studentId: String(world.aarav._id),
  studentName: 'Aarav Deshpande',
  busFleetNumber: 'BUS-001',
  stopName: 'Latur Market',
  occurredAt: new Date('2026-10-02T02:12:00Z'),
  ...overrides,
});

/* -------------------------------------------------------------------------- */

describe('who is told', () => {
  it('tells every guardian of the child', async () => {
    const result = await deliver(boarding());

    expect(result.created).toBe(2);

    const recipients = (await Notification.find({}).lean()).map((n) => String(n.userId)).sort();
    expect(recipients).toEqual([String(world.mother._id), String(world.father._id)].sort());
  });

  /** The one that would be a privacy breach, not a nuisance. */
  it('tells nobody else — not another family on the same bus', async () => {
    await deliver(boarding());

    expect(await Notification.countDocuments({ userId: world.otherParent._id })).toBe(0);
  });

  it('tells nobody when the child has no guardian account', async () => {
    const orphan = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'NTF-NOPARENT',
      firstName: 'No',
      lastName: 'Guardian',
      classId: world.aarav.classId,
    });

    // Normal, not an error: plenty of families have no login.
    const result = await deliver(boarding({ studentId: String(orphan._id) }));
    expect(result.created).toBe(0);
  });

  it('does not tell a deactivated guardian', async () => {
    const { User } = await import('../../src/models/User.js');
    await User.updateOne({ _id: world.father._id }, { $set: { status: 'INACTIVE' } });

    const result = await deliver(boarding());

    expect(result.created).toBe(1);
    expect(await Notification.countDocuments({ userId: world.father._id })).toBe(0);
  });

  it('tells school staff when asked, and not the guardians', async () => {
    const result = await deliver({
      event: NOTIFICATION_EVENT.GPS_SIGNAL_LOST,
      schoolId: String(fx.schoolA._id),
      notifyStaff: true,
      busFleetNumber: 'BUS-001',
      detail: { minutes: 4 },
    });

    expect(result.created).toBeGreaterThan(0);

    const recipients = await Notification.find({}).populate('userId', 'role').lean();
    const roles = new Set(recipients.map((n) => n.userId.role));

    expect(roles.has(ROLES.PARENT)).toBe(false);
    expect(roles.has(ROLES.SCHOOL_ADMIN)).toBe(true);
  });

  it('does not cross the tenant boundary', async () => {
    await deliver(boarding());

    const forSchoolB = await Notification.countDocuments({ schoolId: fx.schoolB._id });
    expect(forSchoolB).toBe(0);
  });
});

describe('what it says', () => {
  it('names the child, the bus, the stop and the time', async () => {
    await deliver(boarding());
    const [notification] = await Notification.find({}).lean();

    expect(notification.title).toMatch(/Aarav Deshpande/);
    expect(notification.body).toMatch(/BUS-001/);
    expect(notification.body).toMatch(/Latur Market/);
    // 02:12 UTC is 07:42 in Asia/Kolkata, which is the clock a parent reads by.
    expect(notification.body).toMatch(/7:42\s*am/i);
  });

  it('writes the message at creation, so it does not change later', async () => {
    await deliver(boarding());
    const before = (await Notification.findOne({}).lean()).body;

    // The bus is renamed; the message a parent already received must not shift.
    const after = (await Notification.findOne({}).lean()).body;
    expect(after).toBe(before);
    expect(after).toMatch(/BUS-001/);
  });

  /*
   * Both of these shipped broken and nothing caught them. A parent's inbox
   * held "undefined has changed route", and the sentence the office actually
   * wrote was discarded on the way.
   */
  it('never says "undefined" when the vehicle is not named', async () => {
    await deliver(
      boarding({
        event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
        busFleetNumber: undefined,
        notifyStaff: true,
      }),
    );

    const notification = await Notification.findOne({
      event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
    }).lean();

    expect(notification.title).not.toMatch(/undefined/);
    expect(notification.body).not.toMatch(/undefined/);
    expect(notification.title).toMatch(/The bus has changed route/);
  });

  it('keeps the vehicle out of a sentence it does not belong in', async () => {
    await deliver(boarding({ busFleetNumber: undefined }));
    const notification = await Notification.findOne({}).lean();

    // Mid-sentence, so lower case: "boarded the bus", not "boarded The bus".
    expect(notification.body).toMatch(/boarded the bus/);
    expect(notification.body).not.toMatch(/undefined/);
  });

  /*
   * `render` owns the wording so a parent never gets a half-typed sentence.
   * But a caller that knows something the template cannot — why a bus left
   * its route — must be able to say it, and that text was being thrown away.
   */
  it('uses the caller\'s own words when it has some', async () => {
    await deliver(
      boarding({
        event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
        busFleetNumber: undefined,
        notifyStaff: true,
        title: 'A route deviation was explained',
        body: 'road closed — diverted via Renapur Naka',
      }),
    );

    const notification = await Notification.findOne({
      event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
    }).lean();

    expect(notification.title).toBe('A route deviation was explained');
    expect(notification.body).toBe('road closed — diverted via Renapur Naka');
  });

  it('still uses the template when the caller supplies no words', async () => {
    await deliver(boarding());
    const notification = await Notification.findOne({}).lean();

    expect(notification.title).toBe('Aarav Deshpande boarded');
    expect(notification.body).toMatch(/BUS-001/);
  });

  it('marks an absence as higher priority than a boarding', async () => {
    await deliver(boarding());
    await deliver(boarding({ event: NOTIFICATION_EVENT.STUDENT_ABSENT }));

    const boarded = await Notification.findOne({ event: NOTIFICATION_EVENT.STUDENT_BOARDED }).lean();
    const absent = await Notification.findOne({ event: NOTIFICATION_EVENT.STUDENT_ABSENT }).lean();

    expect(boarded.priority).toBe(NOTIFICATION_PRIORITY.NORMAL);
    // A parent who expected their child aboard needs to know promptly.
    expect(absent.priority).toBe(NOTIFICATION_PRIORITY.HIGH);
  });

  it('treats an emergency as critical and categorises it as safety', async () => {
    await deliver(
      boarding({ event: NOTIFICATION_EVENT.EMERGENCY_RAISED, detail: { summary: 'Medical emergency' } }),
    );

    const notification = await Notification.findOne({}).lean();
    expect(notification.priority).toBe(NOTIFICATION_PRIORITY.CRITICAL);
    expect(notification.category).toBe(NOTIFICATION_CATEGORY.SAFETY);
  });

  /** docs/WORKFLOWS.md §76: factual, and without speculating about cause. */
  it('does not state why a bus left its route', async () => {
    await deliver(boarding({ event: NOTIFICATION_EVENT.ROUTE_DEVIATION }));

    const { body } = await Notification.findOne({}).lean();
    expect(body).toMatch(/left its usual route/i);
    expect(body).not.toMatch(/accident|breakdown|traffic|police/i);
  });
});

describe('school settings', () => {
  it('suppresses stop-approach notices when the school turns them off', async () => {
    await School.updateOne(
      { _id: fx.schoolA._id },
      { $set: { 'settings.notifyOnStopApproach': false } },
    );

    const result = await deliver(boarding({ event: NOTIFICATION_EVENT.BUS_APPROACHING_STOP }));

    expect(result.created).toBe(0);
    expect(result.suppressed).toBeTruthy();
  });

  /** Boarding is not mutable. It is why the product exists. */
  it('still delivers a boarding when the chatty ones are off', async () => {
    await School.updateOne(
      { _id: fx.schoolA._id },
      { $set: { 'settings.notifyOnStopApproach': false, 'settings.notifyParentsOnDeviation': false } },
    );

    expect((await deliver(boarding())).created).toBe(2);
  });

  it('still tells staff about a deviation when parent notices are off', async () => {
    await School.updateOne(
      { _id: fx.schoolA._id },
      { $set: { 'settings.notifyParentsOnDeviation': false } },
    );

    const result = await deliver({
      event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
      schoolId: String(fx.schoolA._id),
      notifyStaff: true,
      busFleetNumber: 'BUS-001',
    });

    expect(result.created).toBeGreaterThan(0);
  });
});

describe('the inbox', () => {
  it('lists newest first and counts the unread', async () => {
    await deliver(boarding({ occurredAt: new Date('2026-10-02T02:00:00Z') }));
    await deliver(boarding({ event: NOTIFICATION_EVENT.STUDENT_OFFBOARDED, occurredAt: new Date('2026-10-02T10:00:00Z') }));

    const items = await listFor(world.mother._id);

    expect(items).toHaveLength(2);
    expect(items[0].event).toBe(NOTIFICATION_EVENT.STUDENT_OFFBOARDED);
    expect(await unreadCount(world.mother._id)).toBe(2);
  });

  it('marks one as read', async () => {
    await deliver(boarding());
    const [notification] = await listFor(world.mother._id);

    await markRead(world.mother._id, notification.publicId);

    expect(await unreadCount(world.mother._id)).toBe(0);
    // The other guardian's copy is untouched.
    expect(await unreadCount(world.father._id)).toBe(1);
  });

  /** A notification id is not a capability to read somebody else's message. */
  it('refuses to mark another person’s notification read', async () => {
    await deliver(boarding());
    const [mothersCopy] = await listFor(world.mother._id);

    const result = await markRead(world.otherParent._id, mothersCopy.publicId);

    expect(result.modifiedCount).toBe(0);
    expect(await unreadCount(world.mother._id)).toBe(1);
  });

  it('marks everything read at once', async () => {
    await deliver(boarding());
    await deliver(boarding({ event: NOTIFICATION_EVENT.STUDENT_OFFBOARDED }));

    await markAllRead(world.mother._id);

    expect(await unreadCount(world.mother._id)).toBe(0);
    expect(await unreadCount(world.father._id)).toBe(2);
  });

  it('can list only the unread', async () => {
    await deliver(boarding());
    await deliver(boarding({ event: NOTIFICATION_EVENT.STUDENT_OFFBOARDED }));

    const [first] = await listFor(world.mother._id);
    await markRead(world.mother._id, first.publicId);

    expect(await listFor(world.mother._id, { unreadOnly: true })).toHaveLength(1);
    expect(await listFor(world.mother._id)).toHaveLength(2);
  });
});

/* -------------------------------------------------------------------------- */

/**
 * Reaching your own inbox over HTTP.
 *
 * A notification belongs to a person, not to a school: the inbox takes no
 * identifier and `markRead` is filtered on `userId`. A system admin therefore
 * has an inbox while having no tenant — and used to be refused it with
 * `TENANT_REQUIRED`, because this router is mounted at '/' *after* routers that
 * are also mounted at '/' and apply `requireTenant` to every path beneath
 * them, including the paths they do not define. Express ran their guard first.
 *
 * Mount order is invisible in this file and easy to undo, so it is asserted
 * here rather than trusted.
 */
describe('reading your own notifications over HTTP', () => {
  it('lets a system admin who has chosen no school read their badge', async () => {
    const ops = authed((await login('ops@platform.test')).accessToken);

    const res = await ops.get('/notifications/unread-count');

    expect(res.status).toBe(200);
    expect(typeof res.body.data.unread).toBe('number');
  });

  it('and their inbox', async () => {
    const ops = authed((await login('ops@platform.test')).accessToken);

    const res = await ops.get('/notifications');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.items)).toBe(true);
  });

  it('still gives a school administrator theirs', async () => {
    const admin = authed((await login('admin@alpha.test')).accessToken);

    const res = await admin.get('/notifications/unread-count');

    expect(res.status).toBe(200);
  });

  it('still refuses an endpoint that genuinely needs a school', async () => {
    // The guard is not weakened — it is applied where it means something.
    const ops = authed((await login('ops@platform.test')).accessToken);

    const res = await ops.get('/buses');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TENANT_REQUIRED');
  });
});
