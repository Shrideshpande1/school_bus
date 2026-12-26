/**
 * Bus ownership transitions.
 *
 * A bus moves between the school's own fleet and a contractor's: a contract
 * ends, a vehicle is bought outright, a firm takes over two buses mid-year.
 * Both directions are ordinary office work, and the model enforces that
 * ownership and contractor always agree.
 *
 * The case that broke was clearing the contractor. `updateBus` read the
 * incoming fields with `??`, which treats an explicit `null` the same as a
 * missing key — so "this bus is the school's now" validated against the
 * contractor still on the record and came back as "a school-owned bus must not
 * have a contractor." The bus could never leave the contractor.
 *
 * The distinction these tests protect is therefore between a field that was
 * omitted (leave it alone) and a field that was sent as null (clear it).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Contractor } from '../../src/models/Contractor.js';
import { Bus } from '../../src/models/Bus.js';
import { BUS_OWNERSHIP } from '../../src/constants/domain.js';

let fx;
let admin;
let contractor;
let otherContractor;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  admin = await login('admin@alpha.test');

  [contractor, otherContractor] = await Contractor.create([
    { schoolId: fx.schoolA._id, name: 'ABC Transport', contactPerson: 'A Owner' },
    { schoolId: fx.schoolA._id, name: 'Sharada Transport', contactPerson: 'S Owner' },
  ]);
});

/** A bus on the books, owned either by the school or by `contractor`. */
function makeBus(overrides = {}) {
  return Bus.create({
    schoolId: fx.schoolA._id,
    fleetNumber: 'BUS-001',
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: 'MH-24-AB-1001',
    chassisNumber: 'MA1TA2000000001',
    capacity: 40,
    ...overrides,
  });
}

const patch = (id, body) => authed(admin.accessToken).patch(`/buses/${id}`).send(body);

describe('moving a bus between a contractor and the school', () => {
  it('hands a contractor-owned bus back to the school', async () => {
    const bus = await makeBus({
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
    });

    const res = await patch(bus._id, {
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      contractorId: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.ownershipType).toBe(BUS_OWNERSHIP.SCHOOL);
    expect(res.body.data.contractorId).toBeNull();

    const stored = await Bus.findById(bus._id).lean();
    expect(stored.contractorId).toBeNull();
  });

  it('hands a school-owned bus to a contractor', async () => {
    const bus = await makeBus();

    const res = await patch(bus._id, {
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: String(contractor._id),
    });

    expect(res.status).toBe(200);
    expect(res.body.data.ownershipType).toBe(BUS_OWNERSHIP.CONTRACTOR);
    expect(String(res.body.data.contractorId)).toBe(String(contractor._id));
  });

  it('moves a bus from one contractor to another', async () => {
    const bus = await makeBus({
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
    });

    const res = await patch(bus._id, { contractorId: String(otherContractor._id) });

    expect(res.status).toBe(200);
    expect(String(res.body.data.contractorId)).toBe(String(otherContractor._id));
  });
});

describe('the ownership invariant still holds', () => {
  it('refuses a school-owned bus that keeps its contractor', async () => {
    const bus = await makeBus({
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
    });

    // Ownership changes, the contractor is left in place: contradictory.
    const res = await patch(bus._id, { ownershipType: BUS_OWNERSHIP.SCHOOL });

    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/must not have a contractor/i);
  });

  it('refuses a contractor-owned bus with its contractor cleared', async () => {
    const bus = await makeBus({
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
    });

    const res = await patch(bus._id, { contractorId: null });

    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/needs a contractor/i);
  });

  it('refuses a contractor belonging to another school', async () => {
    const foreign = await Contractor.create({
      schoolId: fx.schoolB._id,
      name: 'Beta Haulage',
      contactPerson: 'B Owner',
    });
    const bus = await makeBus();

    const res = await patch(bus._id, {
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: String(foreign._id),
    });

    // Naming another school's contractor reads as "not found", never as a hint
    // that the record exists.
    expect(res.status).toBe(404);
  });
});

describe('an omitted field is not a cleared field', () => {
  it('leaves the contractor alone when the update does not mention it', async () => {
    const bus = await makeBus({
      ownershipType: BUS_OWNERSHIP.CONTRACTOR,
      contractorId: contractor._id,
    });

    const res = await patch(bus._id, { capacity: 44 });

    expect(res.status).toBe(200);
    expect(res.body.data.capacity).toBe(44);
    expect(String(res.body.data.contractorId)).toBe(String(contractor._id));
    expect(res.body.data.ownershipType).toBe(BUS_OWNERSHIP.CONTRACTOR);
  });
});

describe('chassis number is the vehicle\'s permanent identity', () => {
  it('is never returned by the API', async () => {
    const bus = await makeBus();

    const res = await authed(admin.accessToken).get(`/buses/${bus._id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.chassisNumber).toBeUndefined();
  });

  /*
   * The edit form relies on this: it cannot prefill a value the API does not
   * return, so it must not send one back. A rejection here would be a silent
   * failed save on screen.
   */
  it('is ignored rather than rejected when an update omits it', async () => {
    const bus = await makeBus();

    const res = await patch(bus._id, { capacity: 41 });

    expect(res.status).toBe(200);
    const stored = await Bus.findById(bus._id).select('+chassisNumber').lean();
    expect(stored.chassisNumber).toBe('MA1TA2000000001');
  });
});
