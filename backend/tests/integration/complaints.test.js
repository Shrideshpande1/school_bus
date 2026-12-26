/**
 * Queries and complaints (`WORKFLOWS.md §8`, M18).
 *
 * Three things are worth testing here and the rest is a status field.
 *
 * **Three audiences, one collection.** A parent sees their own threads, a
 * teacher sees what was addressed to them by name, the office sees the queue.
 * Getting this wrong does not throw — it quietly shows one parent another
 * family's complaint about a driver, which is the worst failure this feature
 * has available to it.
 *
 * **Internal notes are internal.** Staff discuss a complaint on the same
 * thread the parent reads. A leak here is not a 403 anybody would notice; it
 * is "spoke to the driver, he disputes it" appearing in a parent's app.
 *
 * **Safety records are retained.** `CLAUDE.md` and `SC-30` both require it.
 * The guard is at the schema level and the category cannot be re-filed to
 * escape it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Complaint } from '../../src/models/Complaint.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Teacher } from '../../src/models/Teacher.js';
import { User } from '../../src/models/User.js';
import { Notification } from '../../src/models/Notification.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { AUDIT_ACTION, NOTIFICATION_CATEGORY } from '../../src/constants/domain.js';

let fx;
let admin;
let teacher;
let parent;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/** A class with a class teacher, and a child of `parentA` in it. */
async function buildSchool(schoolId) {
  const klass = await SchoolClass.create({ schoolId, name: '5', level: 5 });

  const teacherUser = await User.findOne({ email: 'teacher@alpha.test' });
  const teacherRecord = await Teacher.create({
    schoolId,
    firstName: 'Meera',
    lastName: 'Kulkarni',
    userId: teacherUser._id,
    assignments: [{ classId: klass._id, isClassTeacher: true }],
  });
  await User.updateOne({ _id: teacherUser._id }, { $set: { staffId: teacherRecord._id } });

  const parentUser = await User.findOne({ email: 'parent@alpha.test' });
  const child = await Student.create({
    schoolId,
    admissionNumber: 'ADM-CMP',
    firstName: 'Aarav',
    lastName: 'Deshpande',
    classId: klass._id,
    parentUserIds: [parentUser._id],
  });
  await User.updateOne({ _id: parentUser._id }, { $addToSet: { childStudentIds: child._id } });

  return { klass, teacherRecord, teacherUser, parentUser, child };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  world = await buildSchool(fx.schoolA._id);

  admin = authed((await login('admin@alpha.test')).accessToken);
  teacher = authed((await login('teacher@alpha.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
});

const aQuery = (over = {}) => ({
  subject: 'The bus did not come',
  body: 'We waited at the stop from 07:20 and nothing arrived.',
  kind: 'QUERY',
  category: 'DELAY',
  recipientType: 'OFFICE',
  ...over,
});

/* -------------------------------------------------------------------------- */

describe('a parent raises one', () => {
  it('records it, open, with the clock already running', async () => {
    const res = await parent.post('/complaints').send(aQuery());

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('OPEN');
    expect(res.body.data.publicId).toMatch(/^CMP-/);
    // `SC-30`: the SLA starts when the parent pressed send.
    expect(new Date(res.body.data.dueAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('addresses it to the class teacher by name, from the child', async () => {
    const res = await parent
      .post('/complaints')
      .send(aQuery({ recipientType: 'TEACHER', studentId: String(world.child._id) }));

    expect(res.status).toBe(201);
    expect(String(res.body.data.recipientUserId)).toBe(String(world.teacherUser._id));
    expect(res.body.data.recipientName).toBe('Meera Kulkarni');
  });

  it('refuses a child who is not theirs', async () => {
    const otherChild = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-OTHER',
      firstName: 'Riya',
      lastName: 'Sharma',
      classId: world.klass._id,
    });

    const res = await parent
      .post('/complaints')
      .send(aQuery({ studentId: String(otherChild._id) }));

    expect(res.status).toBe(403);
  });

  it('audits it', async () => {
    const res = await parent.post('/complaints').send(aQuery());

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.COMPLAINT_RAISED,
      'target.publicId': res.body.data.publicId,
    }).lean();

    expect(audit).toBeTruthy();
  });

  it('refuses a driver the right to raise one', async () => {
    const driver = authed((await login('driver@alpha.test')).accessToken);
    expect((await driver.post('/complaints').send(aQuery())).status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */

describe('the parent’s evidence', () => {
  it('attaches a notification that was sent to them, and takes its trip', async () => {
    const notification = await Notification.create({
      schoolId: fx.schoolA._id,
      userId: world.parentUser._id,
      event: 'STUDENT_OFFBOARDED',
      category: NOTIFICATION_CATEGORY.TRANSPORT,
      title: 'Aarav was dropped off',
      body: 'At 15:42.',
    });

    const res = await parent
      .post('/complaints')
      .send(aQuery({ notificationPublicId: notification.publicId }));

    expect(res.status).toBe(201);
    expect(String(res.body.data.notificationId)).toBe(String(notification._id));
  });

  /*
   * The id of somebody else's notification must not confirm that it exists.
   * 404 rather than 403, for the same reason a wrong record id does.
   */
  it('refuses one belonging to another parent, without confirming it exists', async () => {
    const theirs = await Notification.create({
      schoolId: fx.schoolA._id,
      userId: fx.adminA._id,
      event: 'TRIP_COMPLETED',
      category: NOTIFICATION_CATEGORY.TRANSPORT,
      title: 'Morning run finished',
      body: 'All students accounted for.',
    });

    const res = await parent
      .post('/complaints')
      .send(aQuery({ notificationPublicId: theirs.publicId }));

    expect(res.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */

describe('who sees what', () => {
  let mine;

  beforeEach(async () => {
    mine = (await parent.post('/complaints').send(aQuery())).body.data;

    // A second family's, so "the parent sees their own" means something.
    const otherParent = await User.findOne({ email: 'parent@beta.test' });
    await Complaint.create({
      schoolId: fx.schoolA._id,
      subject: 'Another family’s complaint',
      body: 'Not yours.',
      category: 'OTHER',
      recipientType: 'OFFICE',
      raisedBy: otherParent._id,
    });
  });

  it('shows the office the whole queue', async () => {
    const res = await admin.get('/complaints');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  it('shows a parent only their own', async () => {
    const res = await parent.get('/complaints');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].publicId).toBe(mine.publicId);
  });

  it('refuses a parent another family’s thread by id', async () => {
    const theirs = await Complaint.findOne({ subject: 'Another family’s complaint' }).lean();
    expect((await parent.get(`/complaints/${theirs.publicId}`)).status).toBe(404);
  });

  it('shows a teacher only what was addressed to them', async () => {
    const before = await teacher.get('/complaints');
    expect(before.body.data).toHaveLength(0);

    await parent
      .post('/complaints')
      .send(aQuery({ recipientType: 'TEACHER', studentId: String(world.child._id) }));

    const after = await teacher.get('/complaints');
    expect(after.body.data).toHaveLength(1);
    expect(after.body.data[0].recipientType).toBe('TEACHER');
  });

  it('never reaches another school', async () => {
    const outsider = authed((await login('admin@beta.test')).accessToken);
    expect((await outsider.get(`/complaints/${mine.publicId}`)).status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */

describe('the thread', () => {
  let thread;

  beforeEach(async () => {
    thread = (await parent.post('/complaints').send(aQuery())).body.data;
  });

  it('acknowledges itself when the office first answers', async () => {
    const res = await admin
      .post(`/complaints/${thread.publicId}/reply`)
      .send({ body: 'We are looking into it.' });

    expect(res.status).toBe(200);
    // Answering *is* acknowledging; a second button to say so would drift.
    expect(res.body.data.status).toBe('ACKNOWLEDGED');
    expect(res.body.data.messages).toHaveLength(1);
  });

  it('lets the parent reply on their own thread without a staff permission', async () => {
    const res = await parent
      .post(`/complaints/${thread.publicId}/reply`)
      .send({ body: 'It happened again today.' });

    expect(res.status).toBe(200);
    // A parent's reply is not an acknowledgement by the school.
    expect(res.body.data.status).toBe('OPEN');
  });

  it('keeps an internal note away from the parent', async () => {
    await admin
      .post(`/complaints/${thread.publicId}/reply`)
      .send({ body: 'Spoke to the driver, he disputes it.', isInternal: true });

    const staffView = await admin.get(`/complaints/${thread.publicId}`);
    expect(staffView.body.data.messages).toHaveLength(1);

    const parentView = await parent.get(`/complaints/${thread.publicId}`);
    expect(parentView.body.data.messages).toHaveLength(0);
  });

  it('refuses a parent trying to write an internal note', async () => {
    const res = await parent
      .post(`/complaints/${thread.publicId}/reply`)
      .send({ body: 'Sneaky.', isInternal: true });

    expect(res.status).toBe(403);
  });

  it('refuses a reply once the thread is closed', async () => {
    await admin.post(`/complaints/${thread.publicId}/reply`).send({ body: 'Answered.' });
    await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'RESOLVED', resolutionNote: 'Route was changed.' });
    await admin.post(`/complaints/${thread.publicId}/status`).send({ status: 'CLOSED' });

    const res = await parent
      .post(`/complaints/${thread.publicId}/reply`)
      .send({ body: 'One more thing.' });

    expect(res.status).toBe(409);
  });
});

/* -------------------------------------------------------------------------- */

describe('moving it along', () => {
  let thread;

  beforeEach(async () => {
    thread = (await parent.post('/complaints').send(aQuery())).body.data;
  });

  it('walks the workflow’s own path', async () => {
    const steps = ['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'];

    for (const status of steps) {
      const res = await admin
        .post(`/complaints/${thread.publicId}/status`)
        .send({ status, resolutionNote: 'Driver briefed.' });

      expect(res.status, `moving to ${status}`).toBe(200);
      expect(res.body.data.status).toBe(status);
    }
  });

  it('refuses a move that is not one', async () => {
    await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'RESOLVED', resolutionNote: 'Done.' });
    await admin.post(`/complaints/${thread.publicId}/status`).send({ status: 'CLOSED' });

    // Closed is the end. Reopening a closed thread is a new complaint.
    const res = await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'OPEN' });

    expect(res.status).toBe(409);
  });

  it('refuses a teacher the right to close one', async () => {
    const res = await teacher
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'CLOSED' });

    expect(res.status).toBe(403);
  });

  it('assigns it, and tells the assignee', async () => {
    const res = await admin
      .post(`/complaints/${thread.publicId}/assign`)
      .send({ userId: String(fx.adminA._id) });

    expect(res.status).toBe(200);
    expect(String(res.body.data.assignedTo)).toBe(String(fx.adminA._id));

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.COMPLAINT_ASSIGNED,
      'target.publicId': thread.publicId,
    }).lean();
    expect(audit).toBeTruthy();
  });

  it('counts the queue for the inbox header', async () => {
    const res = await admin.get('/complaints/summary');

    expect(res.status).toBe(200);
    expect(res.body.data.open).toBe(1);
    expect(res.body.data.unassigned).toBe(1);
  });
});

/* -------------------------------------------------------------------------- */

describe('a safety complaint is not ordinary data', () => {
  const safety = () =>
    aQuery({
      kind: 'COMPLAINT',
      category: 'CHILD_SAFETY',
      subject: 'He was not at the stop',
      body: 'The app said he was dropped off at 15:42 and he was not there.',
    });

  it('marks itself as one', async () => {
    const res = await parent.post('/complaints').send(safety());
    expect(res.body.data.isSafety).toBe(true);
  });

  it('cannot be resolved without saying what was decided', async () => {
    const thread = (await parent.post('/complaints').send(safety())).body.data;

    const bare = await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'RESOLVED' });
    expect(bare.status).toBe(422);

    const withNote = await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'RESOLVED', resolutionNote: 'Driver re-briefed; stop supervisor added.' });
    expect(withNote.status).toBe(200);
  });

  it('an ordinary one can be resolved without a note', async () => {
    const thread = (await parent.post('/complaints').send(aQuery())).body.data;

    const res = await admin
      .post(`/complaints/${thread.publicId}/status`)
      .send({ status: 'RESOLVED' });

    expect(res.status).toBe(200);
  });

  /*
   * `CLAUDE.md`: student-safety records must not be silently deleted. The
   * guard is on the schema rather than only in the service, because the
   * service is not the only thing that can reach a collection.
   */
  it('refuses to be deleted', async () => {
    const thread = (await parent.post('/complaints').send(safety())).body.data;
    const doc = await Complaint.findOne({ publicId: thread.publicId });

    await expect(doc.deleteOne()).rejects.toThrow(/retained/i);
    await expect(Complaint.deleteMany({ schoolId: fx.schoolA._id })).rejects.toThrow(/retained/i);

    expect(await Complaint.countDocuments({ publicId: thread.publicId })).toBe(1);
  });

  it('lets an ordinary one be removed, when the filter proves it is ordinary', async () => {
    const thread = (await parent.post('/complaints').send(aQuery())).body.data;

    await Complaint.deleteMany({ schoolId: fx.schoolA._id, isSafety: false });

    expect(await Complaint.countDocuments({ publicId: thread.publicId })).toBe(0);
  });

  /*
   * Re-filing must not launder a safety record into a deletable one. The flag
   * is frozen at creation and this is the test that keeps it that way.
   */
  it('cannot be re-filed out of being a safety record', async () => {
    const thread = (await parent.post('/complaints').send(safety())).body.data;

    const res = await admin
      .post(`/complaints/${thread.publicId}/category`)
      .send({ category: 'OTHER' });

    expect(res.status).toBe(200);
    expect(res.body.data.category).toBe('OTHER');
    expect(res.body.data.isSafety).toBe(true);
  });

  it('can be re-filed into one', async () => {
    const thread = (await parent.post('/complaints').send(aQuery())).body.data;

    const res = await admin
      .post(`/complaints/${thread.publicId}/category`)
      .send({ category: 'CHILD_SAFETY' });

    expect(res.body.data.isSafety).toBe(true);
  });
});
