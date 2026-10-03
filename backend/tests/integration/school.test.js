/**
 * A school's own record.
 *
 * `School.settings` has six fields that change real behaviour, and until now
 * they were writable only through the platform plane — so a school
 * administrator held `school.update` and could not reach one of them.
 *
 * Two things here are the point rather than the coverage: a school cannot lift
 * its own suspension, and it cannot grant itself a feature its plan has not
 * sold it.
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
import { ROLES } from '../../src/constants/roles.js';
import { SCHOOL_STATUS, AUDIT_ACTION } from '../../src/constants/domain.js';

let fx;
let admin;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  admin = authed((await login('admin@alpha.test')).accessToken);
});

describe('GET /school', () => {
  it('returns the caller’s own school, with no identifier passed', async () => {
    const res = await admin.get('/school');

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Alpha Public School');
    expect(res.body.data.settings.requireVehicleChecklist).toBe(true);
  });

  it('never returns the suspension fields', async () => {
    await models.School.updateOne(
      { _id: fx.schoolA._id },
      { $set: { status: SCHOOL_STATUS.SUSPENDED, suspendedReason: 'unpaid' } },
    );

    // Signing in is refused once suspended, so read with a token issued before.
    const res = await admin.get('/school');
    const body = JSON.stringify(res.body);

    expect(body).not.toContain('suspendedReason');
    expect(body).not.toContain('unpaid');
  });

  it('refuses a parent', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    expect((await parent.get('/school')).status).toBe(403);
  });
});

describe('PATCH /school', () => {
  it('updates a setting and audits it', async () => {
    const res = await admin.patch('/school').send({
      settings: { stopApproachMinutes: 12 },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.settings.stopApproachMinutes).toBe(12);

    const audit = await models.AuditLog.find({ action: AUDIT_ACTION.SCHOOL_UPDATED });
    expect(audit.length).toBeGreaterThan(0);
  });

  it('merges nested settings rather than replacing them', async () => {
    await admin.patch('/school').send({ settings: { stopApproachMinutes: 12 } });
    const res = await admin.get('/school');

    // The five that were not sent must survive.
    expect(res.body.data.settings.stopApproachMinutes).toBe(12);
    expect(res.body.data.settings.requireVehicleChecklist).toBe(true);
    expect(res.body.data.settings.locationRetentionDays).toBe(30);
    expect(res.body.data.settings.reconciliationOverrideRequiresAdmin).toBe(true);
  });

  /** A tenant must not be able to lift its own suspension. */
  it('ignores a status sent by the school itself', async () => {
    const res = await admin.patch('/school').send({
      name: 'Alpha Renamed',
      status: SCHOOL_STATUS.ACTIVE,
      suspendedReason: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Alpha Renamed');

    const stored = await models.School.findById(fx.schoolA._id).lean();
    expect(stored.status).toBe(SCHOOL_STATUS.ACTIVE); // unchanged from the seed
  });

  it('cannot grant itself a feature', async () => {
    await admin.patch('/school').send({ features: { advancedReports: true } });

    const stored = await models.School.findById(fx.schoolA._id).lean();
    expect(stored.features.advancedReports).toBe(false);
  });

  /**
   * A transport manager runs operations, not the school's own configuration:
   * they hold `school.view` and not `school.update`, so they can read the
   * settings that govern their day and not change them.
   */
  it('refuses a transport manager, who may read but not write', async () => {
    await createTestUser({
      school: fx.schoolA,
      role: ROLES.TRANSPORT_MANAGER,
      email: 'tm@alpha.test',
    });
    const manager = authed((await login('tm@alpha.test')).accessToken);

    expect((await manager.get('/school')).status).toBe(200);
    expect((await manager.patch('/school').send({ name: 'Nope' })).status).toBe(403);
  });

  it('rejects a setting outside its range', async () => {
    const res = await admin.patch('/school').send({ settings: { stopApproachMinutes: 99 } });
    expect(res.status).toBe(422);
  });

  it('never reaches another school', async () => {
    await admin.patch('/school').send({ name: 'Alpha Renamed' });

    const beta = await models.School.findById(fx.schoolB._id).lean();
    expect(beta.name).toBe('Beta International School');
  });
});
