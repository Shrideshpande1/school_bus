/**
 * Authentication behaviour.
 *
 * These are the tests that would catch a regression in the things that actually
 * protect accounts: rotation, reuse detection, lockout, enumeration resistance
 * and revocation.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { api, base, login, authed, cookieHeader, refreshCookieFrom } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  TEST_PASSWORD,
  models,
} from '../helpers/fixtures.js';
import { SECURITY_EVENT, AUDIT_ACTION } from '../../src/constants/domain.js';
import { hashRefreshToken } from '../../src/models/Session.js';
import { env } from '../../src/config/env.js';
import { supportsTransactions } from '../../src/config/db.js';

let fx;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
});

/**
 * Push a spent token's rotation far enough into the past that it is outside the
 * reuse grace window.
 *
 * The window exists so two tabs restoring the same session at once are read as
 * a race rather than a theft, which means a test for theft has to look like
 * theft: a token replayed long after the legitimate client moved on. Backdating
 * tests the real clock arithmetic rather than stubbing it away.
 */
async function ageOutGrace(refreshToken) {
  const past = new Date(Date.now() - (env.REFRESH_REUSE_GRACE_SECONDS + 60) * 1000);
  await models.Session.updateOne(
    { tokenHash: hashRefreshToken(refreshToken) },
    { $set: { usedAt: past } },
  );
}

describe('POST /auth/login', () => {
  it('signs in with correct credentials and returns an access token', async () => {
    const { res, accessToken, user } = await login('admin@alpha.test');

    expect(res.status).toBe(200);
    expect(accessToken).toBeTruthy();
    expect(user.email).toBe('admin@alpha.test');
    expect(user.role).toBe('SCHOOL_ADMIN');
    expect(user.school.name).toBe('Alpha Public School');
  });

  it('never returns a password hash or token in the user object', async () => {
    const { res } = await login('admin@alpha.test');
    const serialized = JSON.stringify(res.body.data.user);

    expect(serialized).not.toMatch(/passwordHash/i);
    expect(serialized).not.toMatch(/scrypt\$/);
    expect(serialized).not.toMatch(/googleSub/i);
  });

  it('puts the refresh token in an httpOnly cookie, not the response body', async () => {
    const { res } = await login('admin@alpha.test');
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith(`${env.cookie.name}=`));

    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite/i);
    // The body must not carry it: that is the whole reason for the cookie.
    expect(res.body.data.refreshToken).toBeUndefined();
  });

  it('rejects a wrong password', async () => {
    const res = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'admin@alpha.test', password: 'definitely-not-it' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  /**
   * Enumeration resistance: a login form must not be usable to discover which
   * parents are registered at a school.
   */
  it('gives an identical response for an unknown account and a wrong password', async () => {
    const unknown = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'nobody@alpha.test', password: TEST_PASSWORD });

    const wrongPassword = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'admin@alpha.test', password: 'wrong-password-here' });

    expect(unknown.status).toBe(wrongPassword.status);
    expect(unknown.body.error.code).toBe(wrongPassword.body.error.code);
    expect(unknown.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('records a security event for a failed login', async () => {
    await api()
      .post(`${base}/auth/login`)
      .send({ email: 'admin@alpha.test', password: 'wrong-password-here' });

    const events = await models.SecurityLog.find({ event: SECURITY_EVENT.LOGIN_FAILED });
    expect(events).toHaveLength(1);
    expect(events[0].identifier).toBe('admin@alpha.test');
  });

  it('never writes the submitted password into the security log', async () => {
    const secret = 'super-secret-attempt-9999';
    await api().post(`${base}/auth/login`).send({ email: 'admin@alpha.test', password: secret });

    const events = await models.SecurityLog.find({});
    expect(JSON.stringify(events)).not.toContain(secret);
  });

  it('locks the account after the configured number of failures', async () => {
    for (let i = 0; i < env.LOGIN_MAX_ATTEMPTS; i += 1) {
      await api()
        .post(`${base}/auth/login`)
        .send({ email: 'admin@alpha.test', password: `wrong-${i}` });
    }

    // Even the correct password is refused once locked.
    const res = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'admin@alpha.test', password: TEST_PASSWORD });

    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('writes an audit record for a successful sign-in', async () => {
    await login('admin@alpha.test');
    const entries = await models.AuditLog.find({ action: AUDIT_ACTION.USER_LOGIN });

    expect(entries).toHaveLength(1);
    expect(entries[0].actor.role).toBe('SCHOOL_ADMIN');
    expect(String(entries[0].schoolId)).toBe(String(fx.schoolA._id));
  });

  it('refuses a user whose school has been suspended', async () => {
    await models.School.updateOne({ _id: fx.schoolA._id }, { $set: { status: 'SUSPENDED' } });

    const res = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'admin@alpha.test', password: TEST_PASSWORD });

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
  });

  it('asks which school when one address is registered at two of them', async () => {
    // The same person as a parent at Alpha and a teacher at Beta.
    await models.User.create({
      schoolId: fx.schoolB._id,
      role: 'TEACHER',
      email: 'parent@alpha.test',
      firstName: 'Shared',
      lastName: 'Address',
    });

    const res = await api()
      .post(`${base}/auth/login`)
      .send({ email: 'parent@alpha.test', password: TEST_PASSWORD });

    expect(res.status).toBe(422);
    expect(res.body.error.details.requiresSchoolSelection).toBe(true);
  });

  it('resolves the ambiguity when a school slug is supplied', async () => {
    await models.User.create({
      schoolId: fx.schoolB._id,
      role: 'TEACHER',
      email: 'parent@alpha.test',
      firstName: 'Shared',
      lastName: 'Address',
    });

    const { res, user } = await login('parent@alpha.test', TEST_PASSWORD, { schoolSlug: 'alpha-school' });

    expect(res.status).toBe(200);
    expect(user.role).toBe('PARENT');
  });
});

describe('POST /auth/refresh', () => {
  it('exchanges a refresh cookie for a new access token', async () => {
    const { refreshToken } = await login('admin@alpha.test');

    const res = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
  });

  it('rotates the refresh token on every use', async () => {
    const { refreshToken: first } = await login('admin@alpha.test');

    const res = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(first))
      .send({});

    expect(refreshCookieFrom(res)).not.toBe(first);
  });

  it('refuses a refresh token that was used long enough ago to be stolen', async () => {
    const { refreshToken: first } = await login('admin@alpha.test');
    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(first)).send({});
    await ageOutGrace(first);

    const replay = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(first))
      .send({});

    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('SESSION_REVOKED');
  });

  /**
   * The important half of reuse detection: replaying an old token must not only
   * fail, it must invalidate the token the legitimate device is now holding —
   * because we cannot tell which of the two is the thief.
   */
  it('revokes the entire family when a used token is replayed', async () => {
    const { refreshToken: first } = await login('admin@alpha.test');

    const rotated = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(first))
      .send({});
    const second = refreshCookieFrom(rotated);

    // An attacker replays the stolen first token, long after it was spent.
    await ageOutGrace(first);
    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(first)).send({});

    // The legitimate device's current token is now dead too.
    const victim = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(second))
      .send({});

    expect(victim.status).toBe(401);

    const events = await models.SecurityLog.find({ event: SECURITY_EVENT.REFRESH_REUSE_DETECTED });
    expect(events).toHaveLength(1);
    expect(events[0].severity).toBe('CRITICAL');
  });

  it('rejects an unknown refresh token', async () => {
    const res = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader('a'.repeat(43)))
      .send({});

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });
});

/**
 * Two tabs, one cookie.
 *
 * Strict single-use assumes one client per refresh-token family, and a browser
 * is not one. Open the app in two tabs, or come back to a tab that wakes
 * alongside a fresh one, and both exchange the same cookie: one wins the
 * rotation and the other presents a token spent milliseconds ago. Reading that
 * as theft revoked the family and signed the user out of a site they were
 * actively using — the bug these cover.
 *
 * The line being drawn is *when*, not *whether*: a race arrives at once, a
 * thief arrives later.
 */
describe('two tabs refreshing at the same time', () => {
  it('keeps both signed in when the same cookie is exchanged twice at once', async () => {
    const { refreshToken: shared } = await login('admin@alpha.test');

    // Both tabs restore with the cookie they share. No await between them.
    const [a, b] = await Promise.all([
      api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({}),
      api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({}),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    // Each tab holds a token of its own, and each still works afterwards.
    const tokenA = refreshCookieFrom(a);
    const tokenB = refreshCookieFrom(b);
    expect(tokenA).not.toBe(tokenB);

    for (const token of [tokenA, tokenB]) {
      const next = await api()
        .post(`${base}/auth/refresh`)
        .set('Cookie', cookieHeader(token))
        .send({});
      expect(next.status).toBe(200);
    }
  });

  /**
   * The race that was invisible.
   *
   * Two refreshes arriving inside the gap between reading the session and
   * saving it both saw an unspent token, so both passed the replay check and
   * both rotated it. Two live chains in one family, no replay recorded, and the
   * browser keeping only the last cookie it was handed — so the orphaned chain
   * signed its tab out for theft the next time it refreshed.
   *
   * The test above already asserted both tabs get a token, and it passed
   * throughout: the fork was silent, which is exactly what made it hard to see.
   * What distinguishes the fixed code is that the loser now *knows* it lost, so
   * the race is recorded as one.
   */
  /**
   * The interrupted rotation.
   *
   * Retiring the presented token and minting its replacement used to be two
   * separate writes. When the first landed and the second did not — a dropped
   * connection, a database that stopped answering — the family was left with
   * its token spent and nothing live behind it. The client never got a new
   * cookie, so it still held the old one, and its next refresh was a replay
   * against a family with no live token. `isToleratedReplay` requires one, by
   * design, so the replay was recorded as **theft**: CRITICAL, family revoked,
   * and a user signed out of a site they were sitting in front of.
   *
   * This reproduces that state directly rather than trying to kill a database
   * mid-write: a spent token whose successor does not exist is exactly what an
   * interrupted rotation leaves behind, however it got there.
   *
   * What the fix guarantees is that the state is now unreachable — the two
   * writes commit together or not at all. The assertion is therefore about the
   * *successor*: after a rotation, the family always has one.
   */
  it('never leaves a family with a spent token and no successor', async () => {
    const { refreshToken } = await login('admin@alpha.test');

    const rotated = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(rotated.status).toBe(200);

    const spent = await models.Session.findOne({
      tokenHash: hashRefreshToken(refreshToken),
    }).lean();

    expect(spent.usedAt).toBeTruthy();
    expect(spent.revokedReason).toBe('ROTATED');

    // The half that used to be able to go missing on its own.
    const successor = await models.Session.findOne({
      familyId: spent.familyId,
      usedAt: null,
      revokedAt: null,
    }).lean();

    expect(successor).toBeTruthy();
    expect(successor.previousTokenHash).toBe(spent.tokenHash);
  });

  /**
   * The one that fails without the fix.
   *
   * The two tests above hold on the old code too, because in the ordinary
   * case both writes succeed — the defect only appears when the second one
   * does not. So this breaks it on purpose: mint throws once, exactly as a
   * dropped connection would.
   *
   * Atomically, the spend rolls back with it and the client's token is still
   * live, so a retry works. Without the transaction the spend stood alone,
   * and this second call was the replay that got the family revoked for
   * theft.
   */
  it('leaves the presented token usable when minting its replacement fails', async () => {
    if (!(await supportsTransactions())) {
      // Without a replica set `inTransaction` runs the writes unwrapped, so
      // there is no atomicity to assert. Skipping beats a misleading pass.
      return;
    }

    const { refreshToken } = await login('admin@alpha.test');

    const create = vi
      .spyOn(models.Session, 'create')
      .mockRejectedValueOnce(new Error('connection to 127.0.0.1:27017 timed out'));

    const interrupted = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    create.mockRestore();

    expect(interrupted.status).toBeGreaterThanOrEqual(500);

    // Nothing was spent, so the client simply tries again — and it works.
    const retry = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(retry.status).toBe(200);

    // And nobody was accused of stealing anything.
    expect(
      await models.SecurityLog.countDocuments({
        event: SECURITY_EVENT.REFRESH_REUSE_DETECTED,
      }),
    ).toBe(0);
  });

  /**
   * And the consequence that made the defect expensive: with the successor in
   * place, a replay inside the grace window is a race, not a theft.
   *
   * This is the shape the dashboard alert had — a replay five seconds after
   * the token was spent, well inside a thirty-second window, reported as
   * CRITICAL theft. It could only have been reported that way because the
   * family had no live token, which is the state the fix removes.
   */
  it('forgives a prompt replay instead of calling it theft', async () => {
    const { refreshToken } = await login('admin@alpha.test');

    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(refreshToken)).send({});

    const replay = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(replay.status).toBe(200);

    expect(
      await models.SecurityLog.countDocuments({
        event: SECURITY_EVENT.REFRESH_REUSE_DETECTED,
      }),
    ).toBe(0);
  });

  it('records a concurrent rotation as a race rather than forking the family silently', async () => {
    const { refreshToken: shared } = await login('admin@alpha.test');

    const [a, b] = await Promise.all([
      api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({}),
      api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({}),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    // Exactly one of the two lost the claim, and said so.
    const tolerated = await models.SecurityLog.find({
      event: SECURITY_EVENT.REFRESH_RACE_TOLERATED,
    });
    expect(tolerated).toHaveLength(1);
    expect(tolerated[0].severity).toBe('LOW');

    // And nothing was mistaken for theft.
    expect(
      await models.SecurityLog.countDocuments({ event: SECURITY_EVENT.REFRESH_REUSE_DETECTED }),
    ).toBe(0);

    // Only one token was ever spent, so only one rotation happened.
    const spent = await models.Session.countDocuments({
      tokenHash: hashRefreshToken(shared),
      usedAt: { $ne: null },
    });
    expect(spent).toBe(1);
  });

  it('records the race without raising it as an attack', async () => {
    const { refreshToken: shared } = await login('admin@alpha.test');
    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({});
    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({});

    const tolerated = await models.SecurityLog.find({
      event: SECURITY_EVENT.REFRESH_RACE_TOLERATED,
    });
    const alarms = await models.SecurityLog.find({
      event: SECURITY_EVENT.REFRESH_REUSE_DETECTED,
    });

    expect(tolerated).toHaveLength(1);
    expect(tolerated[0].severity).toBe('LOW');
    expect(alarms).toHaveLength(0);
  });

  /** The window is a window, not a licence: one token cannot mint sessions forever. */
  it('stops forgiving the same token after a handful of replays', async () => {
    const { refreshToken: shared } = await login('admin@alpha.test');
    await api().post(`${base}/auth/refresh`).set('Cookie', cookieHeader(shared)).send({});

    const statuses = [];
    for (let i = 0; i < 7; i += 1) {
      const res = await api()
        .post(`${base}/auth/refresh`)
        .set('Cookie', cookieHeader(shared))
        .send({});
      statuses.push(res.status);
    }

    // Five forgiven, then the token is treated as what it now looks like.
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([401, 401]);

    expect(await models.SecurityLog.countDocuments({
      event: SECURITY_EVENT.REFRESH_RACE_TOLERATED,
    })).toBe(5);
    expect(await models.SecurityLog.countDocuments({
      event: SECURITY_EVENT.REFRESH_REUSE_DETECTED,
    })).toBeGreaterThanOrEqual(1);
  });

  /**
   * The grace must not be a way to undo a sign-out. Tolerance requires a live
   * token somewhere in the family, and logging out leaves none.
   */
  it('does not let a spent token outlive an explicit sign-out', async () => {
    const { refreshToken: first } = await login('admin@alpha.test');
    const rotated = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(first))
      .send({});

    await api()
      .post(`${base}/auth/logout`)
      .set('Cookie', cookieHeader(refreshCookieFrom(rotated)))
      .send({});

    // Still well inside the grace window, and still refused.
    const replay = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(first))
      .send({});

    expect(replay.status).toBe(401);
  });
});

describe('Session revocation', () => {
  it('ends the session on logout', async () => {
    const { refreshToken } = await login('admin@alpha.test');

    await api().post(`${base}/auth/logout`).set('Cookie', cookieHeader(refreshToken)).send({});

    const res = await api()
      .post(`${base}/auth/refresh`)
      .set('Cookie', cookieHeader(refreshToken))
      .send({});

    expect(res.status).toBe(401);
  });

  /**
   * "Log out everywhere" has to kill access tokens already in flight, not just
   * refresh tokens — otherwise a stolen access token keeps working for its full
   * lifetime after the user reacted to the theft.
   */
  it('invalidates existing access tokens on logout-all', async () => {
    const { accessToken } = await login('admin@alpha.test');

    const before = await authed(accessToken).get('/auth/me');
    expect(before.status).toBe(200);

    await authed(accessToken).post('/auth/logout-all').send({});

    const after = await authed(accessToken).get('/auth/me');
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('SESSION_REVOKED');
  });

  it('lists active devices and can revoke one', async () => {
    const first = await login('admin@alpha.test', TEST_PASSWORD, { deviceLabel: 'Office desktop' });
    await login('admin@alpha.test', TEST_PASSWORD, { deviceLabel: 'Caretaker phone' });

    const list = await authed(first.accessToken).get('/auth/sessions');
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.filter((s) => s.current)).toHaveLength(1);

    const other = list.body.data.find((s) => !s.current);
    const revoked = await authed(first.accessToken).delete(`/auth/sessions/${other.id}`);
    expect(revoked.status).toBe(200);

    const after = await authed(first.accessToken).get('/auth/sessions');
    expect(after.body.data).toHaveLength(1);
  });
});

describe('Password change', () => {
  it('changes the password and signs every session out', async () => {
    const { accessToken } = await login('admin@alpha.test');

    const res = await authed(accessToken).post('/auth/change-password').send({
      currentPassword: TEST_PASSWORD,
      newPassword: 'A-Brand-New-Passphrase-2026',
      confirmPassword: 'A-Brand-New-Passphrase-2026',
    });
    expect(res.status).toBe(200);

    // The old access token is dead.
    expect((await authed(accessToken).get('/auth/me')).status).toBe(401);

    // The old password no longer works, the new one does.
    expect((await login('admin@alpha.test', TEST_PASSWORD)).res.status).toBe(401);
    expect((await login('admin@alpha.test', 'A-Brand-New-Passphrase-2026')).res.status).toBe(200);
  });

  it('refuses a wrong current password', async () => {
    const { accessToken } = await login('admin@alpha.test');

    const res = await authed(accessToken).post('/auth/change-password').send({
      currentPassword: 'not-the-current-one',
      newPassword: 'A-Brand-New-Passphrase-2026',
      confirmPassword: 'A-Brand-New-Passphrase-2026',
    });

    expect(res.status).toBe(401);
  });

  it('rejects a weak or common new password', async () => {
    const { accessToken } = await login('admin@alpha.test');

    const short = await authed(accessToken).post('/auth/change-password').send({
      currentPassword: TEST_PASSWORD,
      newPassword: 'short',
      confirmPassword: 'short',
    });
    expect(short.status).toBe(422);

    const common = await authed(accessToken).post('/auth/change-password').send({
      currentPassword: TEST_PASSWORD,
      newPassword: 'password123456',
      confirmPassword: 'password123456',
    });
    expect(common.status).toBe(422);
  });
});

describe('GET /auth/config', () => {
  it('reports Google as disabled when no client id is configured', async () => {
    const res = await api().get(`${base}/auth/config`);

    expect(res.status).toBe(200);
    expect(res.body.data.googleEnabled).toBe(false);
    expect(res.body.data.googleClientId).toBeNull();
  });
});

describe('POST /auth/google', () => {
  it('reports that Google sign-in is unavailable rather than failing obscurely', async () => {
    const res = await api()
      .post(`${base}/auth/google`)
      .send({ credential: 'x'.repeat(40) });

    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('GOOGLE_AUTH_UNAVAILABLE');
  });
});
