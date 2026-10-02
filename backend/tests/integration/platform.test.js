/**
 * The platform plane.
 *
 * Every endpoint under `/platform` deliberately reads across tenants, which
 * makes it the one place in the API where the tenant guard is *not* the thing
 * protecting the data — the permission is. So these tests are mostly about who
 * is refused: a school administrator holds `school.view` within their own
 * school and must still not reach this router at all.
 *
 * The other thing checked here is the stack trace. It is the one piece of data
 * in the product that exists only for a platform operator, and a list endpoint
 * that leaked it would be a quiet, permanent disclosure.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  models,
  waitForLogs,
} from '../helpers/fixtures.js';
import { ErrorLog } from '../../src/models/ErrorLog.js';
import { SecurityLog } from '../../src/models/SecurityLog.js';
import { SCHOOL_STATUS, SECURITY_EVENT, AUDIT_ACTION } from '../../src/constants/domain.js';
import { ERROR_SEVERITY, ERROR_CATEGORIES } from '../../src/constants/errorCodes.js';

let fx;
let ops;
let admin;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
});

/* -------------------------------------------------------------------------- */
/* Who may reach it at all                                                    */
/* -------------------------------------------------------------------------- */

describe('platform scope', () => {
  const endpoints = [
    '/platform/summary',
    '/platform/schools',
    '/platform/error-logs',
    '/platform/security-logs',
    '/platform/audit-logs',
  ];

  it.each(endpoints)('refuses a school administrator: %s', async (path) => {
    const res = await admin.get(path);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it.each(endpoints)('allows a platform operator: %s', async (path) => {
    const res = await ops.get(path);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('refuses a parent', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.get('/platform/schools');
    expect(res.status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* Schools                                                                    */
/* -------------------------------------------------------------------------- */

describe('GET /platform/schools', () => {
  it('lists every school, not just one tenant', async () => {
    const res = await ops.get('/platform/schools');

    expect(res.status).toBe(200);
    const names = res.body.data.map((s) => s.name);
    expect(names).toContain('Alpha Public School');
    expect(names).toContain('Beta International School');
  });

  it('counts the people in each school', async () => {
    const res = await ops.get('/platform/schools');
    const alpha = res.body.data.find((s) => s.slug === 'alpha-school');

    // Five users were seeded into Alpha; the system admin belongs to no school.
    expect(alpha.users).toBe(5);
    expect(alpha.buses).toBe(0);
    expect(alpha.students).toBe(0);
  });

  it('filters by status', async () => {
    await models.School.updateOne({ _id: fx.schoolB._id }, { status: SCHOOL_STATUS.TRIAL });

    const res = await ops.get('/platform/schools?status=TRIAL');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].slug).toBe('beta-school');
  });
});

describe('POST /platform/schools', () => {
  const newSchool = (overrides = {}) => ({
    name: 'Gamma Model School',
    slug: 'gamma-school',
    admin: { email: 'head@gamma.test', firstName: 'Meera', lastName: 'Joshi' },
    ...overrides,
  });

  it('creates the tenant and the account that will run it', async () => {
    const res = await ops.post('/platform/schools').send(newSchool());

    expect(res.status).toBe(201);
    expect(res.body.data.school.name).toBe('Gamma Model School');
    expect(res.body.data.administrator.email).toBe('head@gamma.test');
    expect(res.body.data.temporaryPassword).toHaveLength(14);

    // And that account can actually sign in, which is the whole point.
    const signedIn = await login('head@gamma.test', res.body.data.temporaryPassword);
    expect(signedIn.res.status).toBe(200);
    expect(signedIn.user.role).toBe('SCHOOL_ADMIN');
    expect(signedIn.user.mustChangePassword).toBe(true);
  });

  it('starts a new school on trial', async () => {
    const res = await ops.post('/platform/schools').send(newSchool());
    expect(res.body.data.school.status).toBe(SCHOOL_STATUS.TRIAL);
  });

  it('refuses a duplicate slug', async () => {
    await ops.post('/platform/schools').send(newSchool());
    const again = await ops.post('/platform/schools').send(newSchool({ name: 'Another' }));

    expect(again.status).toBe(409);
  });

  it('refuses a school administrator creating a school', async () => {
    const res = await admin.post('/platform/schools').send(newSchool());
    expect(res.status).toBe(403);
  });

  it('records the creation without the password', async () => {
    const res = await ops.post('/platform/schools').send(newSchool());

    const entries = await waitForLogs(models.AuditLog, { action: AUDIT_ACTION.SCHOOL_CREATED });
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain(res.body.data.temporaryPassword);
  });

  it('leaves no school behind when the administrator email is invalid', async () => {
    const before = await models.School.countDocuments({});

    const res = await ops
      .post('/platform/schools')
      .send(newSchool({ admin: { email: 'not-an-email', firstName: 'X' } }));

    expect(res.status).toBe(422);
    expect(await models.School.countDocuments({})).toBe(before);
  });
});

describe('PATCH /platform/schools/:schoolId', () => {
  it('merges nested settings rather than replacing them', async () => {
    const res = await ops
      .patch(`/platform/schools/${fx.schoolA._id}`)
      .send({ settings: { stopApproachMinutes: 12 } });

    expect(res.status).toBe(200);
    expect(res.body.data.settings.stopApproachMinutes).toBe(12);
    // The eleven settings that were not sent must survive.
    expect(res.body.data.settings.requireVehicleChecklist).toBe(true);
    expect(res.body.data.settings.locationRetentionDays).toBe(30);
  });

  it('ignores a status sent through the profile endpoint', async () => {
    const res = await ops
      .patch(`/platform/schools/${fx.schoolA._id}`)
      .send({ name: 'Alpha Renamed', status: SCHOOL_STATUS.SUSPENDED });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Alpha Renamed');
    // Suspension goes through its own permission and demands a reason.
    expect(res.body.data.status).toBe(SCHOOL_STATUS.ACTIVE);
  });
});

describe('PATCH /platform/schools/:id/status', () => {
  it('suspends a school with a reason and records it', async () => {
    const res = await ops
      .patch(`/platform/schools/${fx.schoolB._id}/status`)
      .send({ status: SCHOOL_STATUS.SUSPENDED, reason: 'Subscription lapsed' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe(SCHOOL_STATUS.SUSPENDED);
    expect(res.body.data.suspendedReason).toBe('Subscription lapsed');
    expect(res.body.data.suspendedAt).toBeTruthy();

    const audit = await waitForLogs(models.AuditLog, { action: AUDIT_ACTION.SCHOOL_UPDATED });
    expect(audit[0].changes.status.to).toBe(SCHOOL_STATUS.SUSPENDED);
  });

  it('refuses to suspend without a reason', async () => {
    const res = await ops
      .patch(`/platform/schools/${fx.schoolB._id}/status`)
      .send({ status: SCHOOL_STATUS.SUSPENDED });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('clears the suspension reason when reinstating', async () => {
    await ops
      .patch(`/platform/schools/${fx.schoolB._id}/status`)
      .send({ status: SCHOOL_STATUS.SUSPENDED, reason: 'Subscription lapsed' });

    const res = await ops
      .patch(`/platform/schools/${fx.schoolB._id}/status`)
      .send({ status: SCHOOL_STATUS.ACTIVE });

    expect(res.status).toBe(200);
    expect(res.body.data.suspendedReason).toBeNull();
    expect(res.body.data.suspendedAt).toBeNull();
  });

  it('refuses a school administrator suspending their own school', async () => {
    const res = await admin
      .patch(`/platform/schools/${fx.schoolA._id}/status`)
      .send({ status: SCHOOL_STATUS.SUSPENDED, reason: 'nice try' });

    expect(res.status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* Error log                                                                  */
/* -------------------------------------------------------------------------- */

describe('GET /platform/error-logs', () => {
  const seedError = (overrides = {}) =>
    ErrorLog.create({
      severity: ERROR_SEVERITY.CRITICAL,
      category: ERROR_CATEGORIES.API,
      code: 'INTERNAL_ERROR',
      statusCode: 500,
      message: 'Something went wrong',
      stack: 'Error: Something went wrong\n    at secretInternals (/srv/app.js:1:1)',
      endpoint: '/api/v1/buses',
      method: 'GET',
      occurredAt: new Date(),
      ...overrides,
    });

  it('never returns a stack trace in the list', async () => {
    await seedError();

    const res = await ops.get('/platform/error-logs');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].stack).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('secretInternals');
  });

  it('returns the stack trace on the detail endpoint', async () => {
    const seeded = await seedError();

    const res = await ops.get(`/platform/error-logs/${seeded.errorId}`);

    expect(res.status).toBe(200);
    expect(res.body.data.stack).toContain('secretInternals');
  });

  it('defaults to unresolved and respects the filter', async () => {
    await seedError();
    await seedError({ code: 'ALREADY_SEEN', resolvedAt: new Date() });

    const unresolved = await ops.get('/platform/error-logs?resolved=false');
    expect(unresolved.body.data).toHaveLength(1);
    expect(unresolved.body.data[0].code).toBe('INTERNAL_ERROR');

    const resolved = await ops.get('/platform/error-logs?resolved=true');
    expect(resolved.body.data).toHaveLength(1);
    expect(resolved.body.data[0].code).toBe('ALREADY_SEEN');
  });

  it('honours the time window', async () => {
    await seedError({ occurredAt: new Date(Date.now() - 1000 * 60 * 60 * 72) });

    const recent = await ops.get('/platform/error-logs?sinceHours=24');
    expect(recent.body.data).toHaveLength(0);

    const wider = await ops.get('/platform/error-logs?sinceHours=168');
    expect(wider.body.data).toHaveLength(1);
  });

  it('records who resolved it and why', async () => {
    const seeded = await seedError();

    const res = await ops
      .post(`/platform/error-logs/${seeded.errorId}/resolve`)
      .send({ note: 'Fixed in 1.4.2' });

    expect(res.status).toBe(200);
    expect(res.body.data.resolutionNote).toBe('Fixed in 1.4.2');
    expect(res.body.data.resolvedBy).toBe(String(fx.systemAdmin._id));

    const audit = await waitForLogs(models.AuditLog, { action: AUDIT_ACTION.ERROR_RESOLVED });
    expect(audit).toHaveLength(1);
  });

  it('requires a note when resolving', async () => {
    const seeded = await seedError();

    const res = await ops.post(`/platform/error-logs/${seeded.errorId}/resolve`).send({});
    expect(res.status).toBe(422);
  });
});

/* -------------------------------------------------------------------------- */
/* Security log                                                               */
/* -------------------------------------------------------------------------- */

describe('GET /platform/security-logs', () => {
  it('surfaces a cross-tenant attempt made by a school administrator', async () => {
    // School A's admin reaching for School B is the event this screen exists for.
    await admin.get('/buses').set('x-school-id', String(fx.schoolB._id));

    await waitForLogs(SecurityLog, { event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT });

    const res = await ops.get('/platform/security-logs?event=CROSS_TENANT_ATTEMPT');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0].targetSchoolId.name).toBe('Beta International School');
  });

  it('can exclude the operator’s own authorized access', async () => {
    // Reading a tenant as an operator writes an authorized record each time.
    await ops.get('/buses').set('x-school-id', String(fx.schoolA._id));
    await admin.get('/buses').set('x-school-id', String(fx.schoolB._id));

    await waitForLogs(SecurityLog, { event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT }, { count: 2 });

    const all = await ops.get('/platform/security-logs?event=CROSS_TENANT_ATTEMPT');
    expect(all.body.data.length).toBe(2);

    const attempts = await ops.get(
      '/platform/security-logs?event=CROSS_TENANT_ATTEMPT&excludeAuthorized=true',
    );
    expect(attempts.body.data).toHaveLength(1);
    expect(attempts.body.data[0].role).toBe('SCHOOL_ADMIN');
  });

  it('records a failed login against the email that was typed', async () => {
    await login('admin@alpha.test', 'wrong-password');
    await waitForLogs(SecurityLog, { event: SECURITY_EVENT.LOGIN_FAILED });

    const res = await ops.get('/platform/security-logs?event=LOGIN_FAILED');

    expect(res.body.data[0].identifier).toBe('admin@alpha.test');
    // The attempted password must not be anywhere in the record.
    expect(JSON.stringify(res.body)).not.toContain('wrong-password');
  });
});

/* -------------------------------------------------------------------------- */
/* Summary                                                                    */
/* -------------------------------------------------------------------------- */

describe('GET /platform/summary', () => {
  it('counts tenants and accounts across every school', async () => {
    const res = await ops.get('/platform/summary');

    expect(res.status).toBe(200);
    expect(res.body.data.schools.total).toBe(2);
    expect(res.body.data.schools.active).toBe(2);
    // Five in Alpha, two in Beta, one platform operator.
    expect(res.body.data.usage.users).toBe(8);
    expect(res.body.data.usage.usersByRole.SCHOOL_ADMIN).toBe(2);
  });
});
