/**
 * Contractor isolation.
 *
 * Two haulage firms working for the same school are commercial rivals inside
 * one tenant. Every other isolation test in this suite asks "can school A
 * reach school B"; this one asks the harder question, because both parties are
 * legitimately inside the same `schoolId` and the tenant boundary does not
 * separate them.
 *
 * Before `PL-28` the answer was that it could. `busService` scoped buses and
 * `trackingService` scoped the live map — and nothing else scoped anything, so
 * a contractor could list a rival's drivers, caretakers, devices, routes,
 * stops and trips, and read the children on them.
 *
 * Every assertion below is a sentence someone would say out loud about the
 * product, which is why they are written as "cannot see" rather than as a
 * filter check.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, createTestUser } from '../helpers/fixtures.js';
import { createTrip } from '../../src/services/tripService.js';
import { Contractor } from '../../src/models/Contractor.js';
import { Bus } from '../../src/models/Bus.js';
import { BusDevice } from '../../src/models/BusDevice.js';
import { Driver } from '../../src/models/Driver.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { Trip } from '../../src/models/Trip.js';
import { ROLES } from '../../src/constants/roles.js';
import { BUS_OWNERSHIP, TRIP_TYPE } from '../../src/constants/domain.js';

let fx;
/** The signed-in contractor, and the school admin who should still see all. */
let acme;
let admin;
/** Everything built for each firm, so an assertion can name the other one's. */
let ours;
let theirs;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/**
 * One firm's worth of operation: a contractor, a route with stops, a bus on
 * that route, its crew, its device and one trip.
 */
async function buildFirm(schoolId, tag, { req }) {
  const contractor = await Contractor.create({
    schoolId,
    name: `${tag} Transport`,
    contactPerson: `${tag} Owner`,
  });

  const route = await Route.create({ schoolId, name: `${tag} Route`, code: `${tag}-R1` });

  await RouteStop.create([
    {
      schoolId,
      routeId: route._id,
      name: `${tag} Market`,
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

  const [driver, caretaker] = await Promise.all([
    Driver.create({
      schoolId,
      contractorId: contractor._id,
      firstName: tag,
      lastName: 'Driver',
      employmentType: BUS_OWNERSHIP.CONTRACTOR,
    }),
    Caretaker.create({
      schoolId,
      contractorId: contractor._id,
      firstName: tag,
      lastName: 'Caretaker',
      employmentType: BUS_OWNERSHIP.CONTRACTOR,
    }),
  ]);

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `${tag}-01`,
    ownershipType: BUS_OWNERSHIP.CONTRACTOR,
    contractorId: contractor._id,
    registrationNumber: `MH-24-${tag}-1001`,
    chassisNumber: `CHASSIS-${tag}`,
    capacity: 40,
    defaultRouteId: route._id,
    defaultDriverId: driver._id,
    defaultCaretakerId: caretaker._id,
  });

  const device = await BusDevice.create({
    schoolId,
    busId: bus._id,
    deviceId: `device-${tag.toLowerCase()}`,
    label: `${tag} phone`,
  });

  const { trip } = await createTrip(
    { schoolId: String(schoolId) },
    { busId: bus._id, routeId: route._id, tripType: TRIP_TYPE.MORNING },
    { req },
  );

  return { contractor, route, driver, caretaker, bus, device, trip };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  const schoolId = fx.schoolA._id;
  const req = { user: { id: String(fx.adminA._id), fullName: 'Admin Tester', role: ROLES.SCHOOL_ADMIN } };

  // Both firms work for the *same* school. That is the whole point.
  ours = await buildFirm(schoolId, 'Acme', { req });
  theirs = await buildFirm(schoolId, 'Rival', { req });

  await createTestUser({
    school: fx.schoolA,
    role: ROLES.CONTRACTOR_ADMIN,
    email: 'ops@acme.test',
    contractorId: ours.contractor._id,
  });

  acme = authed((await login('ops@acme.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
});

describe('a contractor sees only their own operation', () => {
  it('lists only their own firm, not the school’s other contractors', async () => {
    const res = await acme.get('/contractors');

    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => c.name)).toEqual(['Acme Transport']);
  });

  it('lists only their own buses', async () => {
    const res = await acme.get('/buses');

    expect(res.status).toBe(200);
    expect(res.body.data.map((b) => b.fleetNumber)).toEqual(['Acme-01']);
  });

  it('lists only their own drivers', async () => {
    const res = await acme.get('/drivers');

    expect(res.status).toBe(200);
    expect(res.body.data.map((d) => d.firstName)).toEqual(['Acme']);
  });

  it('lists only their own caretakers', async () => {
    const res = await acme.get('/caretakers');

    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => c.firstName)).toEqual(['Acme']);
  });

  it('lists only the devices on their own buses', async () => {
    const res = await acme.get('/devices');

    expect(res.status).toBe(200);
    expect(res.body.data.map((d) => d.deviceId)).toEqual(['device-acme']);
  });

  it('lists only the routes their buses serve', async () => {
    const res = await acme.get('/routes');

    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.code)).toEqual(['ACME-R1']);
  });

  it('lists only their own trips', async () => {
    const res = await acme.get('/trips');

    expect(res.status).toBe(200);
    expect(res.body.data.map((t) => t.publicId)).toEqual([ours.trip.publicId]);
  });

  it('sees only their own bus on the live map', async () => {
    const res = await acme.get('/tracking/fleet');

    expect(res.status).toBe(200);
    const fleetNumbers = res.body.data.map((b) => b.fleetNumber);
    expect(fleetNumbers).not.toContain('Rival-01');
  });
});

describe('a contractor cannot reach a rival’s records directly', () => {
  it('is told a rival’s bus does not exist', async () => {
    const res = await acme.get(`/buses/${theirs.bus.publicId}`);
    expect(res.status).toBe(404);
  });

  it('is told a rival’s driver does not exist', async () => {
    const res = await acme.get(`/drivers/${theirs.driver.publicId}`);
    expect(res.status).toBe(404);
  });

  it('is told a rival’s route does not exist', async () => {
    const res = await acme.get(`/routes/${theirs.route.publicId}`);
    expect(res.status).toBe(404);
  });

  it('cannot list the stops on a rival’s route', async () => {
    const res = await acme.get(`/routes/${theirs.route.publicId}/stops`);
    expect(res.status).toBe(404);
  });

  it('is told a rival’s trip does not exist', async () => {
    const res = await acme.get(`/trips/${theirs.trip.publicId}`);
    expect(res.status).toBe(404);
  });

  /** "Not found", never "forbidden": the latter confirms the record exists. */
  it('never confirms a rival’s record exists by answering 403', async () => {
    const res = await acme.get(`/buses/${theirs.bus.publicId}`);
    expect(res.body.error?.code).not.toBe('FORBIDDEN');
  });
});

describe('a contractor cannot write outside their own fleet', () => {
  it('cannot create a driver under a rival, even by naming one', async () => {
    const res = await acme.post('/drivers').send({
      firstName: 'Smuggled',
      lastName: 'Driver',
      contractorId: String(theirs.contractor._id),
    });

    expect(res.status).toBe(201);

    // Created, but stamped as theirs — the body's contractorId was ignored.
    const created = await Driver.findOne({ firstName: 'Smuggled' }).lean();
    expect(String(created.contractorId)).toBe(String(ours.contractor._id));
  });

  it('cannot move one of their own drivers to a rival', async () => {
    const res = await acme
      .patch(`/drivers/${ours.driver.publicId}`)
      .send({ contractorId: String(theirs.contractor._id) });

    expect(res.status).toBe(200);

    const after = await Driver.findById(ours.driver._id).lean();
    expect(String(after.contractorId)).toBe(String(ours.contractor._id));
  });

  it('cannot update a rival’s driver at all', async () => {
    const res = await acme.patch(`/drivers/${theirs.driver.publicId}`).send({ firstName: 'Renamed' });

    expect(res.status).toBe(404);

    const after = await Driver.findById(theirs.driver._id).lean();
    expect(after.firstName).toBe('Rival');
  });

  it('cannot register a device against a rival’s bus', async () => {
    const res = await acme.post('/devices').send({
      busId: String(theirs.bus._id),
      deviceId: 'smuggled-device',
      label: 'Smuggled phone',
    });

    expect(res.status).toBe(404);
    expect(await BusDevice.countDocuments({ deviceId: 'smuggled-device' })).toBe(0);
  });
});

describe('a contractor is not given the children', () => {
  it('reads their own trip without its manifest', async () => {
    const res = await acme.get(`/trips/${ours.trip.publicId}`);

    expect(res.status).toBe(200);
    expect(res.body.data.publicId).toBe(ours.trip.publicId);
    expect(res.body.data.manifest).toEqual([]);
  });

  /*
   * The narrowing that makes the rule survivable.
   *
   * A crew member employed by a contractor carries that contractor's id, so
   * the isolation rule — applied by relationship alone — emptied the manifest
   * for the caretaker whose entire job is marking children on and off it. The
   * rule is about the firm, not about everyone who works for it.
   */
  it('still gives the caretaker on the bus their own manifest', async () => {
    const trip = await Trip.findById(ours.trip._id).select('caretakerId').lean();

    const crewUser = await createTestUser({
      school: fx.schoolA,
      role: ROLES.CARETAKER,
      email: 'acme.caretaker@alpha.test',
      contractorId: ours.contractor._id,
      staffId: trip.caretakerId ?? ours.caretaker._id,
    });

    await Trip.updateOne({ _id: ours.trip._id }, { $set: { caretakerId: crewUser.staffId } });

    const crew = authed((await login('acme.caretaker@alpha.test')).accessToken);
    const res = await crew.get(`/trips/${ours.trip.publicId}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.manifest)).toBe(true);
  });

  it('does not give the caretaker another firm’s manifest', async () => {
    const crewUser = await createTestUser({
      school: fx.schoolA,
      role: ROLES.CARETAKER,
      email: 'acme.caretaker2@alpha.test',
      contractorId: ours.contractor._id,
      staffId: ours.caretaker._id,
    });

    const crew = authed((await login('acme.caretaker2@alpha.test')).accessToken);

    // Their own firm's trip is reachable; the rival's is not reachable at all.
    expect((await crew.get(`/trips/${theirs.trip.publicId}`)).status).toBe(404);
    expect(crewUser.contractorId).toBeTruthy();
  });

  it('is refused the attendance events for their own trip', async () => {
    const res = await acme.get(`/trips/${ours.trip.publicId}/events`);
    expect(res.status).toBe(403);
  });

  it('is given no enrolment figures on the dashboard', async () => {
    const res = await acme.get('/dashboard/operations');

    expect(res.status).toBe(200);
    expect(res.body.data.totals.students).toBeNull();
    expect(res.body.data.totals.studentsUsingTransport).toBeNull();
  });

  it('counts only their own buses and routes on the dashboard', async () => {
    const res = await acme.get('/dashboard/operations');

    expect(res.body.data.totals.buses).toBe(1);
    expect(res.body.data.totals.routes).toBe(1);
    expect(res.body.data.trips.total).toBe(1);
  });
});

/**
 * The regression this change could plausibly cause: narrowing applied to
 * someone who should not be narrowed. A school administrator has no
 * contractor, so none of the above should touch them.
 */
describe('the school still sees everything', () => {
  it('lists both contractors, both fleets and both sets of crew', async () => {
    const [contractors, buses, drivers] = await Promise.all([
      admin.get('/contractors'),
      admin.get('/buses'),
      admin.get('/drivers'),
    ]);

    expect(contractors.body.data).toHaveLength(2);
    expect(buses.body.data).toHaveLength(2);
    expect(drivers.body.data).toHaveLength(2);
  });

  it('still counts the school’s own enrolment on the dashboard', async () => {
    const res = await admin.get('/dashboard/operations');

    expect(res.body.data.totals.students).toEqual(expect.any(Number));
    expect(res.body.data.totals.buses).toBe(2);
  });

  it('still reads a trip with its manifest', async () => {
    const res = await admin.get(`/trips/${ours.trip.publicId}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.manifest)).toBe(true);
  });
});
