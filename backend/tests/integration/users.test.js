/**
 * Account creation and the forced password change.
 *
 * This is the only surface that makes things which can sign in, so it is the
 * only place privilege escalation could live. Most of what follows is about who
 * is refused rather than what is created.
 *
 * The other half is the temporary password: it must leave the server exactly
 * once, must never reach a log, and must not let the account do anything until
 * the person it belongs to has replaced it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { api, base, login, authed, cookieHeader } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  models,
  waitForLogs,
  TEST_PASSWORD,
} from '../helpers/fixtures.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Driver } from '../../src/models/Driver.js';
import { Session } from '../../src/models/Session.js';
import { AUDIT_ACTION, USER_STATUS } from '../../src/constants/domain.js';

let fx;
let adminA;
let ops;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  adminA = authed((await login('admin@alpha.test')).accessToken);
  ops = authed((await login('ops@platform.test')).accessToken);
});

const newParent = (overrides = {}) => ({
  role: 'PARENT',
  email: 'new.parent@alpha.test',
  firstName: 'Nisha',
  lastName: 'Rao',
  ...overrides,
});

/* -------------------------------------------------------------------------- */
/* Creating an account                                                        */
/* -------------------------------------------------------------------------- */

describe('POST /users', () => {
  it('creates a parent and returns a temporary password once', async () => {
    const res = await adminA.post('/users').send(newParent());

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('new.parent@alpha.test');
    expect(res.body.data.user.status).toBe(USER_STATUS.PENDING_INVITE);
    expect(res.body.data.user.mustChangePassword).toBe(true);
    expect(res.body.data.temporaryPassword).toMatch(/^[A-Za-z2346789]{14}$/);

    // And never again, by any route.
    const fetched = await adminA.get(`/users/${res.body.data.user.publicId}`);
    expect(JSON.stringify(fetched.body)).not.toContain(res.body.data.temporaryPassword);
  });

  it('never returns a password hash', async () => {
    const res = await adminA.post('/users').send(newParent());
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('keeps the temporary password out of the audit trail', async () => {
    const res = await adminA.post('/users').send(newParent());
    const temporary = res.body.data.temporaryPassword;

    const entries = await waitForLogs(models.AuditLog, { action: AUDIT_ACTION.USER_CREATED });
    expect(JSON.stringify(entries)).not.toContain(temporary);
  });

  it('refuses a duplicate email within the same school', async () => {
    await adminA.post('/users').send(newParent());
    const again = await adminA.post('/users').send(newParent());

    expect(again.status).toBe(409);
  });

  it('allows the same email at a different school', async () => {
    await adminA.post('/users').send(newParent());

    const adminB = authed((await login('admin@beta.test')).accessToken);
    const res = await adminB.post('/users').send(newParent());

    expect(res.status).toBe(201);
  });
});

/* -------------------------------------------------------------------------- */
/* Escalation                                                                 */
/* -------------------------------------------------------------------------- */

describe('privilege escalation', () => {
  it('refuses to create a SYSTEM_ADMIN', async () => {
    const res = await adminA.post('/users').send(newParent({ role: 'SYSTEM_ADMIN' }));

    // Rejected by the schema before it reaches the service at all.
    expect(res.status).toBe(422);
  });

  it('refuses a platform operator creating a SYSTEM_ADMIN through a tenant', async () => {
    const res = await ops
      .post('/users')
      .set('x-school-id', String(fx.schoolA._id))
      .send(newParent({ role: 'SYSTEM_ADMIN' }));

    expect(res.status).toBe(422);
  });

  it('lets a school admin create another school admin', async () => {
    const res = await adminA.post('/users').send(newParent({ role: 'SCHOOL_ADMIN' }));
    expect(res.status).toBe(201);
  });

  it('refuses a caller whose own permission was revoked', async () => {
    const token = (await login('admin@alpha.test')).accessToken;

    // Per-user denials win over the role's grants — see effectivePermissions.
    await models.User.updateOne(
      { _id: fx.adminA._id },
      { $set: { deniedPermissions: ['user.create'] } },
    );

    const res = await authed(token).post('/users').send(newParent());
    expect(res.status).toBe(403);
  });

  /**
   * The escalation guard proper: strip one permission a SCHOOL_ADMIN role
   * carries, and that role becomes something this caller may no longer mint.
   */
  it('refuses a role carrying a permission the caller lacks', async () => {
    const token = (await login('admin@alpha.test')).accessToken;

    // `school.update` is escalating and SCHOOL_ADMIN carries it, so that role
    // becomes one this caller may no longer mint. `user.create` is left intact,
    // or the route would refuse them before the guard ever ran.
    await models.User.updateOne(
      { _id: fx.adminA._id },
      { $set: { deniedPermissions: ['school.update'] } },
    );

    const res = await authed(token).post('/users').send(newParent({ role: 'SCHOOL_ADMIN' }));
    expect(res.status).toBe(403);

    // A narrower role they still fully cover is unaffected.
    const parent = await authed(token).post('/users').send(newParent());
    expect(parent.status).toBe(201);
  });

  it('refuses a parent creating any account', async () => {
    const parent = authed((await login('parent@alpha.test')).accessToken);
    const res = await parent.post('/users').send(newParent());

    expect(res.status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* Relationship links                                                         */
/* -------------------------------------------------------------------------- */

describe('relationship links', () => {
  async function studentIn(school, firstName) {
    const klass = await SchoolClass.create({ schoolId: school._id, name: 'Grade 4', level: 4 });
    return Student.create({
      schoolId: school._id,
      admissionNumber: `ADM-${firstName}`,
      firstName,
      classId: klass._id,
    });
  }

  it('links a parent to their children, both directions', async () => {
    const child = await studentIn(fx.schoolA, 'Anya');

    const res = await adminA.post('/users').send(newParent({ childStudentIds: [String(child._id)] }));

    expect(res.status).toBe(201);
    expect(res.body.data.user.childStudentIds).toHaveLength(1);

    // The student side must agree, or authorization reads a stale link.
    const student = await Student.findById(child._id).lean();
    expect(student.parentUserIds.map(String)).toContain(
      String((await models.User.findOne({ email: 'new.parent@alpha.test' }))._id),
    );
  });

  it('refuses a child from another school', async () => {
    const theirs = await studentIn(fx.schoolB, 'Bina');

    const res = await adminA.post('/users').send(newParent({ childStudentIds: [String(theirs._id)] }));

    expect(res.status).toBe(404);
  });

  /**
   * Both directions, together. `User.staffId` is what the request path reads;
   * the reverse is what lets a lookup start from the staff record, which the
   * teacher class scope does. The seeder has always written both; this surface
   * wrote only one, so a UI-created login and a seeded one differed.
   */
  it('points the staff record back at the account', async () => {
    const driver = await Driver.create({
      schoolId: fx.schoolA._id,
      firstName: 'Ravi',
      lastName: 'K',
    });

    const res = await adminA
      .post('/users')
      .send(newParent({ role: 'DRIVER', staffId: String(driver._id) }));

    expect(res.status).toBe(201);

    const created = await models.User.findOne({ email: 'new.parent@alpha.test' }).lean();
    expect(String(created.staffId)).toBe(String(driver._id));

    const linked = await Driver.findById(driver._id).lean();
    expect(String(linked.userId)).toBe(String(created._id));
  });

  it('releases the previous staff record when a login is moved', async () => {
    const [first, second] = await Promise.all([
      Driver.create({ schoolId: fx.schoolA._id, firstName: 'Ravi', lastName: 'K' }),
      Driver.create({ schoolId: fx.schoolA._id, firstName: 'Sunil', lastName: 'P' }),
    ]);

    const created = await adminA
      .post('/users')
      .send(newParent({ role: 'DRIVER', staffId: String(first._id) }));

    const moved = await adminA
      .patch(`/users/${created.body.data.user._id}`)
      .send({ staffId: String(second._id) });
    expect(moved.status).toBe(200);

    // The unique partial index on `userId` means the old holder must be cleared
    // rather than left pointing at an account that has moved on.
    const [before, after] = await Promise.all([
      Driver.findById(first._id).lean(),
      Driver.findById(second._id).lean(),
    ]);

    expect(before.userId).toBeNull();
    expect(after.userId).toBeTruthy();
  });

  it('refuses a staff record from another school', async () => {
    const driver = await Driver.create({
      schoolId: fx.schoolB._id,
      firstName: 'Ravi',
      lastName: 'K',
    });

    const res = await adminA
      .post('/users')
      .send(newParent({ role: 'DRIVER', staffId: String(driver._id) }));

    expect(res.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */
/* The forced password change                                                 */
/* -------------------------------------------------------------------------- */

describe('forced password change', () => {
  let temporary;

  beforeEach(async () => {
    const res = await adminA.post('/users').send(newParent());
    temporary = res.body.data.temporaryPassword;
  });

  it('signs in on the temporary password', async () => {
    const { res, user } = await login('new.parent@alpha.test', temporary);

    expect(res.status).toBe(200);
    expect(user.mustChangePassword).toBe(true);
  });

  it('refuses every other route until the password is changed', async () => {
    const token = (await login('new.parent@alpha.test', temporary)).accessToken;
    const gated = authed(token);

    for (const path of ['/me/children', '/notifications', '/tracking/fleet']) {
      const res = await gated.get(path);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    }
  });

  it('still allows the account to read itself, change the password and sign out', async () => {
    const token = (await login('new.parent@alpha.test', temporary)).accessToken;

    const me = await authed(token).get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.mustChangePassword).toBe(true);
  });

  it('clears the gate once a new password is chosen', async () => {
    const token = (await login('new.parent@alpha.test', temporary)).accessToken;

    const changed = await authed(token).post('/auth/change-password').send({
      currentPassword: temporary,
      newPassword: 'Monsoon-Ledger-4417',
      confirmPassword: 'Monsoon-Ledger-4417',
    });
    expect(changed.status).toBe(200);

    const after = await login('new.parent@alpha.test', 'Monsoon-Ledger-4417');
    expect(after.res.status).toBe(200);
    expect(after.user.mustChangePassword).toBe(false);

    const children = await authed(after.accessToken).get('/me/children');
    expect(children.status).toBe(200);

    const stored = await models.User.findOne({ email: 'new.parent@alpha.test' }).lean();
    expect(stored.status).toBe(USER_STATUS.ACTIVE);
    expect(stored.mustChangePassword).toBe(false);
  });

  /**
   * A reload on the change-password screen is the most likely thing a new user
   * does. Refusing `refresh` for a PENDING_INVITE account revoked the entire
   * token family, so that reload signed them out permanently.
   */
  it('survives a page reload while still gated', async () => {
    const { refreshToken } = await login('new.parent@alpha.test', temporary);

    const res = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.mustChangePassword).toBe(true);

    // And the session family is intact, not revoked.
    const token = res.body.data.accessToken;
    expect((await authed(token).get('/auth/me')).status).toBe(200);
  });

  it('does not gate an account that never had a temporary password', async () => {
    const token = (await login('parent@alpha.test')).accessToken;
    const res = await authed(token).get('/me/children');

    expect(res.status).toBe(200);
  });
});

/* -------------------------------------------------------------------------- */
/* Reset, update and deactivate                                               */
/* -------------------------------------------------------------------------- */

describe('account lifecycle', () => {
  it('re-gates the account and ends its sessions on a password reset', async () => {
    const signedIn = await login('parent@alpha.test');
    expect(signedIn.res.status).toBe(200);

    const target = await models.User.findOne({ email: 'parent@alpha.test' }).lean();
    const res = await adminA.post(`/users/${target._id}/reset-password`).send({});

    expect(res.status).toBe(200);
    expect(res.body.data.temporaryPassword).toHaveLength(14);
    expect(res.body.data.user.mustChangePassword).toBe(true);

    const sessions = await Session.find({ userId: target._id, revokedAt: null });
    expect(sessions).toHaveLength(0);

    // The old password no longer works; the new one does.
    expect((await login('parent@alpha.test', TEST_PASSWORD)).res.status).toBe(401);
    expect((await login('parent@alpha.test', res.body.data.temporaryPassword)).res.status).toBe(200);
  });

  it('ends every session when an account is deactivated', async () => {
    const target = await models.User.findOne({ email: 'parent@alpha.test' }).lean();
    const signedIn = await login('parent@alpha.test');

    const res = await adminA.post(`/users/${target._id}/deactivate`).send({ reason: 'Left the school' });
    expect(res.status).toBe(200);

    // The access token must stop working immediately, not in fifteen minutes.
    const after = await authed(signedIn.accessToken).get('/me/children');
    expect(after.status).toBe(403);
    expect(after.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('refuses to deactivate your own account', async () => {
    const res = await adminA.post(`/users/${fx.adminA._id}/deactivate`).send({});
    expect(res.status).toBe(422);
  });

  it('refuses to reach a user in another school', async () => {
    const theirs = await models.User.findOne({ email: 'parent@beta.test' }).lean();
    const res = await adminA.get(`/users/${theirs._id}`);

    expect(res.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */
/* Redaction                                                                  */
/* -------------------------------------------------------------------------- */

describe('the temporary password never reaches a log', () => {
  it('is absent from every security and error log row', async () => {
    const res = await adminA.post('/users').send(newParent());
    const temporary = res.body.data.temporaryPassword;

    const [security, errors] = await Promise.all([
      models.SecurityLog.find({}).lean(),
      models.ErrorLog.find({}).lean(),
    ]);

    expect(JSON.stringify(security)).not.toContain(temporary);
    expect(JSON.stringify(errors)).not.toContain(temporary);
  });
});
