/**
 * Route deviations — the half of Workflow §4 that had no route.
 *
 * Detection has worked since M5; `RouteDeviationEvent` was written by
 * `geofenceService` and read by nothing but a dashboard count. These cover the
 * two steps that were missing, and the split of permissions between them.
 *
 * That split is the thing worth testing. The crew explains; the office signs
 * off. A crew that could resolve its own deviation would make the record
 * self-certifying, and a bus off route with children aboard is exactly the
 * event somebody else should have to agree about.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, models } from '../helpers/fixtures.js';
import { RouteDeviationEvent } from '../../src/models/RouteDeviationEvent.js';
import { Trip } from '../../src/models/Trip.js';
import { Bus } from '../../src/models/Bus.js';
import { Route } from '../../src/models/Route.js';
import { Caretaker } from '../../src/models/Caretaker.js';
import { DEVIATION_STATUS } from '../../src/constants/domain.js';

let fx;
let admin;
let caretaker;
let deviation;
let trip;

beforeAll(connectTestDb);
afterAll(closeTestDb);

/** A trip with a caretaker on it, and a deviation raised against that trip. */
async function seedDeviation(school, caretakerUserId) {
  const [bus, route] = await Promise.all([
    Bus.create({
      schoolId: school._id,
      fleetNumber: `BUS-${Math.random().toString(36).slice(2, 6)}`,
      registrationNumber: `MH-${Math.random().toString(36).slice(2, 8)}`,
      chassisNumber: `CH-${Math.random().toString(36).slice(2, 10)}`,
      capacity: 40,
      ownershipType: 'SCHOOL',
    }),
    Route.create({ schoolId: school._id, name: 'Route A' }),
  ]);

  const record = await Caretaker.create({
    schoolId: school._id,
    firstName: 'Sneha',
    lastName: 'Tester',
    userId: caretakerUserId,
  });
  await models.User.updateOne({ _id: caretakerUserId }, { $set: { staffId: record._id } });

  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);

  const created = await Trip.create({
    schoolId: school._id,
    // `publicId` is claimed from an atomic counter in `tripService.createTrip`
    // (ADR-020), not defaulted on the model, so a direct create supplies one.
    publicId: `TRIP-TEST-${Math.random().toString(36).slice(2, 8)}`,
    busId: bus._id,
    routeId: route._id,
    tripType: 'MORNING',
    serviceDate: day,
    caretakerId: record._id,
  });

  const event = await RouteDeviationEvent.create({
    schoolId: school._id,
    tripId: created._id,
    busId: bus._id,
    routeId: route._id,
    detectedAt: new Date(),
    location: { type: 'Point', coordinates: [76.5, 18.4] },
    distanceFromRouteMeters: 508,
    durationSeconds: 185,
    status: DEVIATION_STATUS.DETECTED,
  });

  return { trip: created, event };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  const seeded = await seedDeviation(fx.schoolA, fx.caretakerA._id);
  trip = seeded.trip;
  deviation = seeded.event;

  admin = authed((await login('admin@alpha.test')).accessToken);
  caretaker = authed((await login('caretaker@alpha.test')).accessToken);
});

describe('GET /route-deviations', () => {
  it('lists the school’s deviations', async () => {
    const res = await admin.get('/route-deviations');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].distanceFromRouteMeters).toBe(508);
    expect(res.body.data[0].busId.fleetNumber).toBeTruthy();
  });

  it('filters to the open ones', async () => {
    await RouteDeviationEvent.updateOne(
      { _id: deviation._id },
      { $set: { status: DEVIATION_STATUS.RESOLVED } },
    );

    expect((await admin.get('/route-deviations?open=true')).body.data).toHaveLength(0);
    expect((await admin.get('/route-deviations')).body.data).toHaveLength(1);
  });

  it('never shows another school’s deviations', async () => {
    const adminB = authed((await login('admin@beta.test')).accessToken);
    const res = await adminB.get('/route-deviations');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it('refuses a parent', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    expect((await parent.get('/route-deviations')).status).toBe(403);
  });
});

describe('the crew explains, the office signs off', () => {
  it('lets the caretaker on that trip give a reason', async () => {
    const res = await caretaker
      .post(`/route-deviations/${deviation._id}/reason`)
      .send({ reason: 'ROAD_CLOSED', note: 'Barshi Road shut at the level crossing' });

    expect(res.status).toBe(200);
    expect(res.body.data.reason).toBe('ROAD_CLOSED');
    // Explained, not closed — it still wants a human.
    expect(res.body.data.status).toBe(DEVIATION_STATUS.AUTHORIZED);
    expect(res.body.data.reportedBy.firstName).toBeTruthy();
  });

  /** The reason this is worth a test: the record must not be self-certifying. */
  it('does not let the crew resolve it', async () => {
    const res = await caretaker
      .post(`/route-deviations/${deviation._id}/resolve`)
      .send({ note: 'all fine' });

    expect(res.status).toBe(403);
  });

  it('refuses a caretaker who is not on that trip', async () => {
    await Trip.updateOne({ _id: trip._id }, { $set: { caretakerId: null } });

    const res = await caretaker
      .post(`/route-deviations/${deviation._id}/reason`)
      .send({ reason: 'TRAFFIC' });

    expect(res.status).toBe(403);
  });

  it('lets an administrator resolve it, with a note', async () => {
    const res = await admin
      .post(`/route-deviations/${deviation._id}/resolve`)
      .send({ note: 'Spoke to the driver; diversion was signposted.' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe(DEVIATION_STATUS.RESOLVED);
    expect(res.body.data.resolutionNote).toContain('signposted');
    expect(res.body.data.resolvedBy.firstName).toBeTruthy();
  });

  it('requires a note to resolve', async () => {
    const res = await admin.post(`/route-deviations/${deviation._id}/resolve`).send({});
    expect(res.status).toBe(422);
  });

  it('refuses to resolve the same one twice', async () => {
    await admin.post(`/route-deviations/${deviation._id}/resolve`).send({ note: 'done' });
    const again = await admin.post(`/route-deviations/${deviation._id}/resolve`).send({ note: 'again' });

    expect(again.status).toBe(409);
  });

  it('refuses a reason on an already-resolved deviation', async () => {
    await admin.post(`/route-deviations/${deviation._id}/resolve`).send({ note: 'done' });
    const res = await caretaker
      .post(`/route-deviations/${deviation._id}/reason`)
      .send({ reason: 'TRAFFIC' });

    expect(res.status).toBe(409);
  });

  it('never reaches a deviation in another school', async () => {
    const adminB = authed((await login('admin@beta.test')).accessToken);
    const res = await adminB
      .post(`/route-deviations/${deviation._id}/resolve`)
      .send({ note: 'not mine' });

    expect(res.status).toBe(404);
  });
});

describe('GET /trips/:tripId/route-deviations', () => {
  it('gives the crew the open ones on their trip', async () => {
    const res = await caretaker.get(`/trips/${trip._id}/route-deviations`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('drops out once resolved', async () => {
    await admin.post(`/route-deviations/${deviation._id}/resolve`).send({ note: 'done' });
    const res = await caretaker.get(`/trips/${trip._id}/route-deviations`);

    expect(res.body.data).toHaveLength(0);
  });
});
