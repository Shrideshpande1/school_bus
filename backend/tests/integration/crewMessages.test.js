/**
 * Crew-to-parent contact (`CA-08`, `CA-10`, `CA-11`, M20).
 *
 * The feature is three constraints and a notification. The constraints are
 * what make the channel "approved", so they are what is tested:
 *
 *   - **The audience is derived, never typed.** There is no recipient field.
 *     A caretaker reaches this run's parents because the manifest says who
 *     they are, and cannot reach anybody else by any means the API offers.
 *   - **Only their own trip.** A caretaker on bus three has no standing to
 *     tell bus seven's families anything.
 *   - **A message about one child goes to that child's guardians.** Telling
 *     thirty families that somebody's child is missing is a disclosure, not
 *     a notification.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createTestUser,
} from '../helpers/fixtures.js';
import { ROLES } from '../../src/constants/roles.js';
import { CrewMessage } from '../../src/models/CrewMessage.js';
import { Notification } from '../../src/models/Notification.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip } from '../../src/services/tripService.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Teacher } from '../../src/models/Teacher.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Route } from '../../src/models/Route.js';
import { User } from '../../src/models/User.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { deliver } from '../../src/services/notificationService.js';
import { AUDIT_ACTION, BUS_OWNERSHIP, TRIP_TYPE } from '../../src/constants/domain.js';

let fx;
let admin;
let caretaker;
let world;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/**
 * One run, two children with different parents, and a caretaker who is
 * actually on it.
 */
async function buildRun(schoolId) {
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

  const caretakerUser = await User.findOne({ email: 'caretaker@alpha.test' });
  const caretakerRecord = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Jadhav',
    userId: caretakerUser._id,
  });
  await User.updateOne({ _id: caretakerUser._id }, { $set: { staffId: caretakerRecord._id } });

  const parentUser = await User.findOne({ email: 'parent@alpha.test' });

  // A second family, so "this run's parents" means more than one household.
  const otherParent = await createTestUser({
    school: { _id: schoolId },
    role: ROLES.PARENT,
    email: 'second.parent@alpha.test',
  });

  const [childA, childB] = await Student.create([
    {
      schoolId,
      admissionNumber: 'ADM-CM1',
      firstName: 'Aarav',
      lastName: 'Deshpande',
      classId: klass._id,
      parentUserIds: [parentUser._id],
    },
    {
      schoolId,
      admissionNumber: 'ADM-CM2',
      firstName: 'Riya',
      lastName: 'Sharma',
      classId: klass._id,
      parentUserIds: [otherParent._id],
    },
  ]);

  /*
   * Both buses come crewed: a trip is refused without a driver, and without a
   * caretaker on a vehicle that carries one. The second run still proves the
   * trip boundary — it is a different crew, not an absent one.
   */
  const driver = await Driver.create({
    schoolId,
    firstName: 'Rahul',
    lastName: 'Patil',
    phone: '+91 93000 10001',
  });

  const otherCaretaker = await Caretaker.create({
    schoolId,
    firstName: 'Kavita',
    lastName: 'Deshmukh',
    phone: '+91 93000 20002',
  });

  const [bus, otherBus] = await Bus.create([
    {
      schoolId,
      fleetNumber: 'BUS-001',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-CM-1001',
      chassisNumber: 'CHASSIS-CM',
      capacity: 40,
    },
    {
      schoolId,
      fleetNumber: 'BUS-002',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-CM-1002',
      chassisNumber: 'CHASSIS-CM2',
      capacity: 40,
    },
  ]);

  const route = await Route.create({ schoolId, name: 'North', code: 'N1' });
  const stops = await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: 'Latur Market',
      sequence: 1,
      geofenceRadiusMeters: 100,
      location: { type: 'Point', coordinates: [76.56, 18.4] },
    },
  ]);

  const localCtx = { schoolId: String(schoolId) };

  /*
   * Through the real assignment and trip services rather than inserting
   * manifest rows by hand: the manifest is what decides the audience, so a
   * test that fabricated one would be proving the audience rule against a
   * shape the product never produces.
   */
  for (const child of [childA, childB]) {
    await assignStudent(localCtx, {
      studentId: child._id,
      busId: bus._id,
      routeId: route._id,
      pickupStopId: stops[0]._id,
      dropStopId: stops[0]._id,
    });
  }

  const { trip } = await createTrip(localCtx, {
    busId: bus._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    driverId: driver._id,
    caretakerId: caretakerRecord._id,
  });

  /** A second run, crewed by somebody else, to prove the trip boundary. */
  const { trip: otherTrip } = await createTrip(localCtx, {
    busId: otherBus._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    driverId: driver._id,
    caretakerId: otherCaretaker._id,
  });

  return { klass, trip, otherTrip, bus, childA, childB, parentUser, otherParent, teacherUser };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  world = await buildRun(fx.schoolA._id);

  admin = authed((await login('admin@alpha.test')).accessToken);
  caretaker = authed((await login('caretaker@alpha.test')).accessToken);
});

const late = (over = {}) => ({
  kind: 'RUNNING_LATE',
  audiences: ['TRIP_PARENTS'],
  delayMinutes: 20,
  ...over,
});

/** The queue is skipped in tests, so delivery is driven directly. */
const deliverTo = (userIds, body = {}) =>
  deliver({
    event: 'CREW_MESSAGE',
    schoolId: String(fx.schoolA._id),
    userIds,
    title: 'x',
    body: 'y',
    ...body,
  });

/* -------------------------------------------------------------------------- */

describe('telling this run’s parents (`CA-10`)', () => {
  it('sends one, and says how many it reached', async () => {
    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());

    expect(res.status).toBe(201);
    expect(res.body.data.publicId).toMatch(/^CMS-/);
    // Two children, two different households.
    expect(res.body.data.reached).toBe(2);
  });

  /*
   * The wording is the school's, not the crew member's. A family should never
   * receive a half-typed sentence from a moving bus.
   */
  it('writes the message itself, from the kind and the delay', async () => {
    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());

    expect(res.body.data.title).toBe('Bus BUS-001 is running late');
    expect(res.body.data.body).toContain('about 20 minutes');
  });

  it('adds the crew member’s own line to the school’s wording, not instead of it', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ note: 'Held at the level crossing.' }));

    expect(res.body.data.body).toContain('running');
    expect(res.body.data.body).toContain('Held at the level crossing.');
  });

  it('records what was said, so it can be answered for later', async () => {
    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());

    const stored = await CrewMessage.findOne({ publicId: res.body.data.publicId }).lean();
    expect(stored.sentByName).toBeTruthy();
    expect(stored.reach.TRIP_PARENTS).toBe(2);

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.CREW_MESSAGE_SENT,
      'target.publicId': res.body.data.publicId,
    }).lean();
    expect(audit).toBeTruthy();
  });

  it('refuses a message with nobody to send it to', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ audiences: [] }));

    expect(res.status).toBe(422);
  });
});

/* -------------------------------------------------------------------------- */

describe('the trip boundary', () => {
  it('refuses a run this crew member is not on', async () => {
    const res = await caretaker.post(`/trips/${world.otherTrip._id}/messages`).send(late());

    expect(res.status).toBe(403);
  });

  /*
   * An administrator holds `crew_message.view` and not `crew_message.send`.
   * The message says "the person with your child is telling you something",
   * and the office sending one would make that untrue.
   */
  it('refuses an administrator sending on the crew’s behalf', async () => {
    const res = await admin.post(`/trips/${world.trip._id}/messages`).send(late());

    expect(res.status).toBe(403);
  });

  it('refuses a parent outright', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);

    expect((await parent.post(`/trips/${world.trip._id}/messages`).send(late())).status).toBe(403);
  });

  it('never reaches another school’s trip', async () => {
    const outsider = authed((await login('admin@beta.test')).accessToken);

    expect((await outsider.get(`/trips/${world.trip._id}/messages`)).status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */

describe('a message about one child', () => {
  it('needs to say which child', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send({ kind: 'CHILD_NOT_AT_STOP', audiences: ['TRIP_PARENTS'] });

    expect(res.status).toBe(422);
  });

  /* The disclosure this guards against: thirty families told about one child. */
  it('reaches only that child’s guardians, not the whole run', async () => {
    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send({
      kind: 'CHILD_NOT_AT_STOP',
      audiences: ['TRIP_PARENTS'],
      studentId: String(world.childA._id),
    });

    expect(res.status).toBe(201);
    expect(res.body.data.reached).toBe(1);
    expect(res.body.data.title).toContain('Aarav Deshpande');
  });

  it('refuses a child who is not on this run', async () => {
    const elsewhere = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-ELSE',
      firstName: 'Neha',
      lastName: 'Patil',
      classId: world.klass._id,
    });

    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send({
      kind: 'CHILD_NOT_AT_STOP',
      audiences: ['TRIP_PARENTS'],
      studentId: String(elsewhere._id),
    });

    expect(res.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */

describe('upward, not just outward (`CA-11`)', () => {
  it('reaches the class teacher of the children on the run', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ audiences: ['CLASS_TEACHERS'] }));

    expect(res.status).toBe(201);
    expect(res.body.data.reach.CLASS_TEACHERS).toBe(1);
  });

  it('reaches the transport desk', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ audiences: ['OFFICE'] }));

    expect(res.status).toBe(201);
    expect(res.body.data.reach.OFFICE).toBeGreaterThan(0);
  });

  it('reaches all three at once without telling anybody twice', async () => {
    const res = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ audiences: ['TRIP_PARENTS', 'CLASS_TEACHERS', 'OFFICE'] }));

    expect(res.status).toBe(201);

    const counted =
      res.body.data.reach.TRIP_PARENTS +
      res.body.data.reach.CLASS_TEACHERS +
      res.body.data.reach.OFFICE;

    // Deduplicated: the total told is never more than the sum of the parts.
    expect(res.body.data.reached).toBeLessThanOrEqual(counted);
    expect(res.body.data.reached).toBeGreaterThanOrEqual(res.body.data.reach.TRIP_PARENTS);
  });
});

/* -------------------------------------------------------------------------- */

describe('what the parent actually receives', () => {
  it('arrives as a notification, with no phone number anywhere in it', async () => {
    const sent = await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ note: 'Held at the level crossing.' }));

    await deliverTo([String(world.parentUser._id)], {
      title: sent.body.data.title,
      body: sent.body.data.body,
    });

    const row = await Notification.findOne({ userId: world.parentUser._id }).lean();

    expect(row).toBeTruthy();
    expect(row.title).toContain('running late');
    // `CA-08`: an approved channel is one where neither side learns a number.
    expect(JSON.stringify(row)).not.toMatch(/\+?\d{10}/);
  });
});

/* -------------------------------------------------------------------------- */

describe('the record', () => {
  it('lists what was said on a run, newest first', async () => {
    await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());
    await caretaker
      .post(`/trips/${world.trip._id}/messages`)
      .send(late({ kind: 'ARRIVING_SOON', delayMinutes: undefined }));

    const res = await caretaker.get(`/trips/${world.trip._id}/messages`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0].kind).toBe('ARRIVING_SOON');
  });

  it('shows the office what its crews have been telling families', async () => {
    await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());

    const res = await admin.get('/crew-messages');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].busId.fleetNumber).toBe('BUS-001');
  });

  /*
   * This is the account of what a school told a family about a journey their
   * child was on. It outlives the dispute it will eventually be used to
   * settle.
   */
  it('cannot be deleted', async () => {
    const res = await caretaker.post(`/trips/${world.trip._id}/messages`).send(late());
    const doc = await CrewMessage.findOne({ publicId: res.body.data.publicId });

    await expect(doc.deleteOne()).rejects.toThrow(/retained/i);
    await expect(CrewMessage.deleteMany({ schoolId: fx.schoolA._id })).rejects.toThrow(/retained/i);

    expect(await CrewMessage.countDocuments({})).toBe(1);
  });
});
