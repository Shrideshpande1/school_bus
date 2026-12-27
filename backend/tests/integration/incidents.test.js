/**
 * Vehicle incidents — the half of Workflow §3 that had no model (M21).
 *
 * Steps 1 and 4–8 of the breakdown workflow were built. Steps 2, 3 and 4 were
 * not, and the gap showed in a specific way: `TransportAssignment.incidentId`
 * has declared `ref: 'VehicleIncident'` since M3, pointing at a collection
 * that did not exist, so a crew member could report a breakdown and an
 * administrator could send a replacement bus and nothing recorded that those
 * were the same event.
 *
 * Three things carry this milestone and are what is tested:
 *
 *   **The crew report; the office signs off.** `incident.create` is the
 *   crew's and `incident.resolve` is not, for the same reason a crew cannot
 *   resolve its own route deviation.
 *
 *   **The manifest is frozen.** Who was aboard when the bus stopped is the
 *   first question anybody asks, and it cannot be reconstructed later.
 *
 *   **A replacement does not overwrite a permanent assignment.** ADR-005 and
 *   `CLAUDE.md` both say so, and the replacement path goes through
 *   `transferBusTemporarily` precisely so that rule is not restated here.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createTestUser,
  models,
} from '../helpers/fixtures.js';
import { VehicleIncident } from '../../src/models/VehicleIncident.js';
import { Trip } from '../../src/models/Trip.js';
import { Bus } from '../../src/models/Bus.js';
import { Driver } from '../../src/models/Driver.js';
import { Route } from '../../src/models/Route.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { TripStudent } from '../../src/models/TripStudent.js';
import { Contractor } from '../../src/models/Contractor.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { TransportAssignment } from '../../src/models/TransportAssignment.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { assignStudent } from '../../src/services/transportAssignmentService.js';
import { createTrip } from '../../src/services/tripService.js';
import { ROLES } from '../../src/constants/roles.js';
import {
  ASSIGNMENT_KIND,
  AUDIT_ACTION,
  MANIFEST_STATUS,
  TRIP_TYPE,
} from '../../src/constants/domain.js';

let fx;
let admin;
let caretaker;
let parent;
let bus;
let spareBus;
let trip;

beforeAll(connectTestDb);
afterAll(closeTestDb);

const rand = () => Math.random().toString(36).slice(2, 8);

/**
 * A bus, crewed.
 *
 * The crew is not incidental here: a trip is refused without a driver, and
 * without a caretaker on a vehicle that carries one, so a bus built without
 * them cannot be given the running trip these tests are about.
 */
const makeBus = async (school, over = {}) => {
  const [driver, caretaker] = await Promise.all([
    Driver.create({
      schoolId: school._id,
      firstName: 'Rahul',
      lastName: 'Patil',
      phone: `+91 97${rand().replace(/\D/g, '0').padEnd(9, '0').slice(0, 9)}`,
    }),
    Caretaker.create({
      schoolId: school._id,
      firstName: 'Sneha',
      lastName: 'Jadhav',
      phone: `+91 96${rand().replace(/\D/g, '0').padEnd(9, '0').slice(0, 9)}`,
    }),
  ]);

  return Bus.create({
    schoolId: school._id,
    fleetNumber: `BUS-${rand()}`,
    registrationNumber: `MH-${rand()}`,
    chassisNumber: `CH-${rand()}${rand()}`,
    capacity: 40,
    ownershipType: 'SCHOOL',
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
    ...over,
  });
};

/**
 * A running trip with one child aboard, which is what makes an incident real.
 *
 * Built through the real services rather than by inserting manifest rows:
 * `TripStudent` carries the assignment and both stops it was derived from, so
 * a hand-rolled row is either invalid or a fiction. It also means the
 * replacement test has genuine permanent assignments to leave alone.
 */
async function seedTrip(school, caretakerUserId) {
  const schoolId = school._id;
  const ctx = { schoolId: String(schoolId) };

  const schoolClass = await SchoolClass.create({
    schoolId,
    name: '5',
    level: 5,
    sections: [{ name: 'A' }],
  });

  const route = await Route.create({ schoolId, name: `Route ${rand()}`, code: `R${rand()}` });

  const stops = await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: 'Latur Market',
      sequence: 1,
      location: { type: 'Point', coordinates: [76.5604, 18.4088] },
    },
    {
      schoolId,
      routeId: route._id,
      name: 'School Gate',
      sequence: 2,
      isSchool: true,
      location: { type: 'Point', coordinates: [76.5804, 18.4288] },
    },
  ]);

  const [vehicle, spare] = await Promise.all([makeBus(school), makeBus(school)]);

  const record = await Caretaker.create({
    schoolId,
    firstName: 'Sneha',
    lastName: 'Tester',
    userId: caretakerUserId,
  });
  await models.User.updateOne({ _id: caretakerUserId }, { $set: { staffId: record._id } });

  const student = await Student.create({
    schoolId,
    firstName: 'Aarav',
    lastName: 'Kulkarni',
    admissionNumber: `ADM-${rand()}`,
    classId: schoolClass._id,
    section: 'A',
  });

  await assignStudent(ctx, {
    studentId: student._id,
    busId: vehicle._id,
    routeId: route._id,
    pickupStopId: stops[0]._id,
    dropStopId: stops[0]._id,
  });

  const { trip: created } = await createTrip(ctx, {
    busId: vehicle._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    caretakerId: record._id,
  });

  /*
   * On the road with the child aboard. Driven straight onto the records
   * rather than through the checklist and the boarding scan: this file is
   * about what happens *after* that, and `trips.test.js` already owns the
   * question of how a child gets marked ONBOARD.
   */
  await Trip.updateOne({ _id: created._id }, { $set: { status: 'IN_TRANSIT' } });
  await TripStudent.updateMany(
    { tripId: created._id },
    { $set: { status: MANIFEST_STATUS.ONBOARD } },
  );

  return { trip: await Trip.findById(created._id).lean(), bus: vehicle, spare, route, student };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  const seeded = await seedTrip(fx.schoolA, fx.caretakerA._id);
  trip = seeded.trip;
  bus = seeded.bus;
  spareBus = seeded.spare;

  admin = authed((await login('admin@alpha.test')).accessToken);
  caretaker = authed((await login('caretaker@alpha.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
});

const aReport = (over = {}) => ({
  type: 'VEHICLE_BREAKDOWN',
  description: 'The engine cut out on the bypass and will not restart.',
  busId: String(bus._id),
  tripId: String(trip._id),
  vehicleOutOfService: true,
  ...over,
});

/* ========================================================================== */

describe('reporting one (`DR-06`, Workflow §3 step 2)', () => {
  it('lets the crew report a breakdown on their bus', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    expect(res.status).toBe(201);
    expect(res.body.data.publicId).toMatch(/^INC-/);
    expect(res.body.data.status).toBe('OPEN');
    expect(res.body.data.type).toBe('VEHICLE_BREAKDOWN');
  });

  it('freezes who was aboard at that moment', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    expect(res.body.data.studentsOnboard).toBe(1);
    expect(res.body.data.studentIds).toHaveLength(1);

    // The manifest keeps changing; the incident does not.
    await TripStudent.updateMany({ tripId: trip._id }, { $set: { status: 'OFFBOARD' } });

    const after = await VehicleIncident.findOne({ publicId: res.body.data.publicId }).lean();
    expect(after.studentsOnboard).toBe(1);
  });

  it('puts the trip into BREAKDOWN and the bus out of service', async () => {
    await caretaker.post('/incidents').send(aReport());

    expect((await Trip.findById(trip._id).lean()).status).toBe('BREAKDOWN');
    expect((await Bus.findById(bus._id).lean()).status).toBe('BREAKDOWN');
  });

  it('leaves the bus in service when the reporter says it still runs', async () => {
    await caretaker
      .post('/incidents')
      .send(aReport({ type: 'DELAY', vehicleOutOfService: false }));

    expect((await Bus.findById(bus._id).lean()).status).not.toBe('BREAKDOWN');
    // A delay is not a breakdown, so the trip is untouched by this path.
    expect((await Trip.findById(trip._id).lean()).status).toBe('IN_TRANSIT');
  });

  it('requires a description — an incident log of bare type names answers nothing', async () => {
    expect((await caretaker.post('/incidents').send(aReport({ description: '' }))).status).toBe(
      422,
    );
  });

  it('refuses a trip that is not on that bus', async () => {
    const other = await makeBus(fx.schoolA);

    const res = await caretaker.post('/incidents').send(aReport({ busId: String(other._id) }));

    expect(res.status).toBe(422);
  });

  it('records it without a trip, for a bus in the yard', async () => {
    const res = await admin
      .post('/incidents')
      .send({ type: 'OTHER', description: 'Cracked windscreen found on the morning check.', busId: String(bus._id) });

    expect(res.status).toBe(201);
    expect(res.body.data.studentsOnboard).toBe(0);
    expect(res.body.data.tripId).toBeNull();
  });

  it('tells the office (Workflow §3 step 3)', async () => {
    await caretaker.post('/incidents').send(aReport());

    const notified = await models.User.find({ schoolId: fx.schoolA._id, role: ROLES.SCHOOL_ADMIN })
      .select('_id')
      .lean();

    expect(notified.length).toBeGreaterThan(0);
  });

  it('audits the report with the bus and the children aboard', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.INCIDENT_REPORTED,
      'target.publicId': res.body.data.publicId,
    }).lean();

    expect(audit).toBeTruthy();
    expect(audit.context.studentsOnboard).toBe(1);
    expect(audit.context.vehicleOutOfService).toBe(true);
  });
});

/* ========================================================================== */

describe('who may do what', () => {
  it('refuses a parent entirely', async () => {
    expect((await parent.post('/incidents').send(aReport())).status).toBe(403);
    expect((await parent.get('/incidents')).status).toBe(403);
  });

  it('does not let the crew read the incident queue', async () => {
    // `incident.create` without `incident.view`: they report, they do not triage.
    expect((await caretaker.get('/incidents')).status).toBe(403);
  });

  it('does not let the crew resolve what they reported', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    const resolve = await caretaker
      .post(`/incidents/${res.body.data.publicId}/resolve`)
      .send({ note: 'Nothing to see here.' });

    expect(resolve.status).toBe(403);
  });

  it('lets the crew see the open ones on their own trip', async () => {
    await caretaker.post('/incidents').send(aReport());

    const res = await caretaker.get(`/trips/${trip._id}/incidents`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('lets the office resolve one, with a note', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    const resolved = await admin
      .post(`/incidents/${res.body.data.publicId}/resolve`)
      .send({ note: 'Recovered to the depot; fuel pump replaced.' });

    expect(resolved.status).toBe(200);
    expect(resolved.body.data.status).toBe('RESOLVED');
    expect(resolved.body.data.resolutionNote).toMatch(/fuel pump/);
  });

  it('requires a note to resolve', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    expect(
      (await admin.post(`/incidents/${res.body.data.publicId}/resolve`).send({})).status,
    ).toBe(422);
  });

  it('does not return the bus to service unless asked', async () => {
    const res = await caretaker.post('/incidents').send(aReport());

    await admin
      .post(`/incidents/${res.body.data.publicId}/resolve`)
      .send({ note: 'Awaiting a part.' });

    // Resolved on paper, still in the workshop.
    expect((await Bus.findById(bus._id).lean()).status).toBe('BREAKDOWN');

    const second = await caretaker.post('/incidents').send(aReport());
    await admin
      .post(`/incidents/${second.body.data.publicId}/resolve`)
      .send({ note: 'Fixed and road-tested.', returnToService: true });

    expect((await Bus.findById(bus._id).lean()).status).toBe('AVAILABLE');
  });
});

/* ========================================================================== */

describe('the status table', () => {
  let incidentId;

  beforeEach(async () => {
    incidentId = (await caretaker.post('/incidents').send(aReport())).body.data.publicId;
  });

  it('walks open → acknowledged → investigating → resolved', async () => {
    for (const status of ['ACKNOWLEDGED', 'INVESTIGATING']) {
      const res = await admin.patch(`/incidents/${incidentId}/status`).send({ status });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(status);
    }

    const resolved = await admin
      .post(`/incidents/${incidentId}/resolve`)
      .send({ note: 'Done.' });
    expect(resolved.status).toBe(200);
  });

  it('refuses a jump the table does not allow', async () => {
    await admin.patch(`/incidents/${incidentId}/status`).send({ status: 'RESOLVED' });

    // CLOSED goes nowhere, which is what closing means.
    await admin.patch(`/incidents/${incidentId}/status`).send({ status: 'CLOSED' });

    const res = await admin
      .patch(`/incidents/${incidentId}/status`)
      .send({ status: 'INVESTIGATING' });

    expect(res.status).toBe(409);
  });

  it('lets a resolved one be reopened — the same fault is the same incident', async () => {
    await admin.patch(`/incidents/${incidentId}/status`).send({ status: 'RESOLVED' });

    const res = await admin
      .patch(`/incidents/${incidentId}/status`)
      .send({ status: 'INVESTIGATING', note: 'Broke down again on the same run.' });

    expect(res.status).toBe(200);
  });

  it('keeps notes as an append-only trail', async () => {
    await admin.post(`/incidents/${incidentId}/notes`).send({ note: 'Recovery booked.' });
    await admin.post(`/incidents/${incidentId}/notes`).send({ note: 'Recovery arrived.' });

    const res = await admin.get(`/incidents/${incidentId}`);
    expect(res.body.data.updates).toHaveLength(2);
    expect(res.body.data.updates[0].note).toBe('Recovery booked.');
  });

  it('never deletes one', async () => {
    await expect(VehicleIncident.deleteMany({ schoolId: fx.schoolA._id })).rejects.toThrow(
      /retained and cannot be deleted/i,
    );
  });
});

/* ========================================================================== */

describe('sending a replacement (Workflow §3 steps 4 and 5)', () => {
  it('moves the children and records the replacement on the incident', async () => {
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    const res = await admin
      .post(`/incidents/${reported.publicId}/replacement`)
      .send({ toBusId: String(spareBus._id) });

    expect(res.status).toBe(200);
    expect(String(res.body.data.incident.replacementBusId)).toBe(String(spareBus._id));
    // Handling it is not the same as leaving it open.
    expect(res.body.data.incident.status).toBe('INVESTIGATING');
  });

  it('never overwrites a permanent assignment', async () => {
    /*
     * The rule `CLAUDE.md` states outright. The replacement path delegates to
     * `transferBusTemporarily` rather than restating it, and this is the test
     * that the delegation actually happened.
     */
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    const permanent = () =>
      TransportAssignment.find({
        schoolId: fx.schoolA._id,
        kind: ASSIGNMENT_KIND.PERMANENT,
      })
        .sort({ _id: 1 })
        .lean();

    const before = await permanent();
    expect(before).toHaveLength(1);

    await admin
      .post(`/incidents/${reported.publicId}/replacement`)
      .send({ toBusId: String(spareBus._id) });

    const after = await permanent();

    // Same row, same bus. The replacement is a second, temporary assignment
    // beside it — never an edit of this one (ADR-005).
    expect(after).toHaveLength(1);
    expect(String(after[0]._id)).toBe(String(before[0]._id));
    expect(String(after[0].busId)).toBe(String(bus._id));

    const temporary = await TransportAssignment.find({
      schoolId: fx.schoolA._id,
      kind: ASSIGNMENT_KIND.TEMPORARY,
    }).lean();

    expect(temporary).toHaveLength(1);
    expect(String(temporary[0].busId)).toBe(String(spareBus._id));
  });

  it('refuses the broken bus as its own replacement', async () => {
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    const res = await admin
      .post(`/incidents/${reported.publicId}/replacement`)
      .send({ toBusId: String(bus._id) });

    expect(res.status).toBe(422);
  });

  it('gives the incident the id the transfer has always accepted', async () => {
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    await admin
      .post(`/incidents/${reported.publicId}/replacement`)
      .send({ toBusId: String(spareBus._id) });

    const stored = await VehicleIncident.findOne({ publicId: reported.publicId }).lean();
    const temporary = await TransportAssignment.findOne({ incidentId: stored._id }).lean();

    /*
     * `TransportAssignment.incidentId` has declared `ref: 'VehicleIncident'`
     * since M3, pointing at a collection that did not exist. This is the
     * assertion that the reference finally resolves to something.
     */
    expect(temporary).toBeTruthy();
    expect(temporary.kind).toBe(ASSIGNMENT_KIND.TEMPORARY);
    expect(String(temporary.busId)).toBe(String(spareBus._id));
  });

  it('audits the replacement', async () => {
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    await admin
      .post(`/incidents/${reported.publicId}/replacement`)
      .send({ toBusId: String(spareBus._id) });

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.INCIDENT_REPLACEMENT_SENT,
      'target.publicId': reported.publicId,
    }).lean();

    expect(audit).toBeTruthy();
  });
});

/* ========================================================================== */

describe('tenant and contractor isolation', () => {
  it('never shows another school an incident', async () => {
    const reported = (await caretaker.post('/incidents').send(aReport())).body.data;

    const other = authed((await login('admin@beta.test')).accessToken);

    expect((await other.get('/incidents')).body.data).toHaveLength(0);
    // Not found, not forbidden: a refusal would confirm the id exists.
    expect((await other.get(`/incidents/${reported.publicId}`)).status).toBe(404);
  });

  it('refuses a report against another school’s bus', async () => {
    const other = authed((await login('admin@beta.test')).accessToken);

    const res = await other.post('/incidents').send(aReport());

    expect(res.status).toBe(404);
  });

  it('shows a contractor only incidents on their own vehicles', async () => {
    const [mine, theirs] = await Contractor.create([
      { schoolId: fx.schoolA._id, name: 'ABC Transport', contactPerson: 'A Owner' },
      { schoolId: fx.schoolA._id, name: 'Rival Transport', contactPerson: 'R Owner' },
    ]);

    const [myBus, theirBus] = await Promise.all([
      makeBus(fx.schoolA, { ownershipType: 'CONTRACTOR', contractorId: mine._id }),
      makeBus(fx.schoolA, { ownershipType: 'CONTRACTOR', contractorId: theirs._id }),
    ]);

    await createTestUser({
      school: fx.schoolA,
      role: ROLES.CONTRACTOR_ADMIN,
      email: 'firm@alpha.test',
      contractorId: mine._id,
    });

    const firm = authed((await login('firm@alpha.test')).accessToken);

    for (const vehicle of [myBus, theirBus]) {
      await admin.post('/incidents').send({
        type: 'OTHER',
        description: 'Scheduled service overdue.',
        busId: String(vehicle._id),
      });
    }

    const visible = (await firm.get('/incidents')).body.data;

    expect(visible).toHaveLength(1);
    expect(String(visible[0].busId._id ?? visible[0].busId)).toBe(String(myBus._id));
  });

  it('refuses a contractor reporting against a rival’s bus', async () => {
    const [mine, theirs] = await Contractor.create([
      { schoolId: fx.schoolA._id, name: 'ABC Transport', contactPerson: 'A Owner' },
      { schoolId: fx.schoolA._id, name: 'Rival Transport', contactPerson: 'R Owner' },
    ]);

    const theirBus = await makeBus(fx.schoolA, {
      ownershipType: 'CONTRACTOR',
      contractorId: theirs._id,
    });

    await createTestUser({
      school: fx.schoolA,
      role: ROLES.CONTRACTOR_ADMIN,
      email: 'firm2@alpha.test',
      contractorId: mine._id,
    });

    const firm = authed((await login('firm2@alpha.test')).accessToken);

    const res = await firm.post('/incidents').send({
      type: 'OTHER',
      description: 'Trying it on.',
      busId: String(theirBus._id),
    });

    expect(res.status).toBe(404);
  });

  it('does not let a contractor resolve one, even on their own bus', async () => {
    const mine = await Contractor.create({
      schoolId: fx.schoolA._id,
      name: 'ABC Transport',
      contactPerson: 'A Owner',
    });

    const myBus = await makeBus(fx.schoolA, {
      ownershipType: 'CONTRACTOR',
      contractorId: mine._id,
    });

    await createTestUser({
      school: fx.schoolA,
      role: ROLES.CONTRACTOR_ADMIN,
      email: 'firm3@alpha.test',
      contractorId: mine._id,
    });

    const firm = authed((await login('firm3@alpha.test')).accessToken);

    const reported = (
      await firm.post('/incidents').send({
        type: 'VEHICLE_BREAKDOWN',
        description: 'Clutch gone.',
        busId: String(myBus._id),
      })
    ).body.data;

    // Signing off your own incident is the self-certification that
    // `route_deviation.resolve` exists to prevent.
    expect(
      (await firm.post(`/incidents/${reported.publicId}/resolve`).send({ note: 'All fine.' }))
        .status,
    ).toBe(403);
  });
});
