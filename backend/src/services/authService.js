/**
 * Authentication.
 *
 * Local sign-in, Google sign-in, refresh-token rotation with reuse detection,
 * and session revocation.
 *
 * The three decisions worth knowing about:
 *
 *   Enumeration — a wrong email and a wrong password are indistinguishable, in
 *   both the response and the time taken. A login form must not be usable to
 *   discover which parents are registered at a school.
 *
 *   Rotation — every refresh mints a new token and retires the old one. A token
 *   presented twice means it was captured, so the whole family is revoked.
 *
 *   Lockout — counted in Redis for speed, mirrored to the user document so a
 *   Redis flush cannot reset an attacker's budget.
 */
import { OAuth2Client } from 'google-auth-library';
import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { Session, generateRefreshToken, hashRefreshToken, generateFamilyId } from '../models/Session.js';
import { hashPassword, verifyPassword, needsRehash, dummyVerify } from '../utils/password.js';
import { signAccessToken, accessTokenTtlSeconds } from './tokenService.js';
import { recordAudit, recordSecurityEvent } from './auditService.js';
import { redis, keys } from '../config/redis.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { inTransaction } from '../utils/transaction.js';
import { AppError, invalidCredentials } from '../errors/AppError.js';
import { ERROR_CODES, ERROR_SEVERITY } from '../constants/errorCodes.js';
import { AUDIT_ACTION, SECURITY_EVENT, USER_STATUS, AUTH_PROVIDER } from '../constants/domain.js';
import { ROLES } from '../constants/roles.js';

const log = logger.child({ module: 'auth' });

const googleClient = env.googleEnabled ? new OAuth2Client(env.GOOGLE_CLIENT_ID) : null;

/* -------------------------------------------------------------------------- */
/* Lockout                                                                    */
/* -------------------------------------------------------------------------- */

const lockKey = (identifier) => keys.loginAttempts(identifier.toLowerCase());

async function registerFailedAttempt(identifier, user, req) {
  const key = lockKey(identifier);
  let count = 0;
  try {
    count = await redis.incr(key);
    if (count === 1) await redis.expire(key, env.LOGIN_LOCK_MINUTES * 60);
  } catch (err) {
    // Redis down: fall back to the persisted counter rather than skipping lockout.
    log.warn({ err: err.message }, 'Lockout counter unavailable, using stored count');
    count = (user?.failedLoginCount ?? 0) + 1;
  }

  if (user) {
    const update = { $inc: { failedLoginCount: 1 } };
    if (count >= env.LOGIN_MAX_ATTEMPTS) {
      update.$set = { lockedUntil: new Date(Date.now() + env.LOGIN_LOCK_MINUTES * 60_000) };
    }
    await User.updateOne({ _id: user._id }, update);
  }

  await recordSecurityEvent({
    event: count >= env.LOGIN_MAX_ATTEMPTS ? SECURITY_EVENT.LOGIN_LOCKED : SECURITY_EVENT.LOGIN_FAILED,
    severity: count >= env.LOGIN_MAX_ATTEMPTS ? ERROR_SEVERITY.HIGH : ERROR_SEVERITY.LOW,
    req,
    identifier,
    userId: user?._id,
    schoolId: user?.schoolId,
    detail: { attempt: count, limit: env.LOGIN_MAX_ATTEMPTS },
  });

  return count;
}

async function clearFailedAttempts(identifier, user) {
  try {
    await redis.del(lockKey(identifier));
  } catch {
    // Not worth failing a successful login over.
  }
  if (user?.failedLoginCount) {
    await User.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockedUntil: null } });
  }
}

async function assertNotLocked(identifier, user, req) {
  if (user?.isLocked) {
    await recordSecurityEvent({
      event: SECURITY_EVENT.LOGIN_LOCKED,
      severity: ERROR_SEVERITY.MEDIUM,
      req,
      identifier,
      userId: user._id,
    });
    throw new AppError(
      ERROR_CODES.ACCOUNT_LOCKED,
      `Too many failed attempts. Try again in ${env.LOGIN_LOCK_MINUTES} minutes.`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

const deviceInfoFrom = (req, deviceId) => ({
  deviceId: deviceId ?? null,
  userAgent: req?.get?.('user-agent')?.slice(0, 400),
  label: req?.body?.deviceLabel?.slice?.(0, 120),
});

/**
 * Issue an access token plus a fresh refresh token, recording the session.
 * `familyId` is carried across rotations so a device keeps one identity.
 */
async function issueSession(
  user,
  req,
  { familyId, previousTokenHash = null, deviceId, mongoSession = null } = {},
) {
  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  /*
   * The array form, because that is the only one `create` accepts options on.
   * `mongoSession` is how a rotation keeps retiring the old token and minting
   * its replacement in one commit — see `refresh`.
   */
  const [session] = await Session.create(
    [
      {
        userId: user._id,
        schoolId: user.schoolId ?? null,
        familyId: familyId ?? generateFamilyId(),
        tokenHash: hashRefreshToken(refreshToken),
        previousTokenHash,
        device: deviceInfoFrom(req, deviceId),
        ip: req?.ip,
        expiresAt,
      },
    ],
    mongoSession ? { session: mongoSession } : {},
  );

  const accessToken = signAccessToken(user, { sessionId: session._id });

  return {
    accessToken,
    refreshToken,
    expiresIn: accessTokenTtlSeconds(),
    sessionId: String(session._id),
  };
}

/** The user shape returned to the client. Never includes credentials. */
export const publicUser = (user, school) => ({
  id: user.publicId,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName,
  fullName: user.fullName,
  role: user.role,
  phone: user.phone,
  avatarUrl: user.avatarUrl,
  locale: user.locale,
  school: school
    ? { id: school.publicId, name: school.name, slug: school.slug, timezone: school.timezone }
    : null,
  // Drives UI affordances only. The server never trusts this back.
  childCount: user.childStudentIds?.length ?? 0,
  /*
   * Lets the client route straight to the change-password screen rather than
   * discovering it by collecting a 403 on every other request. The server
   * enforces the same thing in `requirePasswordChange`.
   */
  mustChangePassword: Boolean(user.mustChangePassword),
});

/* -------------------------------------------------------------------------- */
/* Local sign-in                                                              */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} params
 * @param {string} params.email
 * @param {string} params.password
 * @param {string} [params.schoolSlug]  disambiguates one address used at two schools
 * @param {string} [params.deviceId]
 */
export async function login({ email, password, schoolSlug, deviceId }, req) {
  const identifier = email.toLowerCase();

  /**
   * Email is unique per school, so the same address can exist at two schools.
   * Without a slug we accept it only when exactly one account matches — never
   * by guessing which one was meant.
   */
  const query = { email: identifier };
  if (schoolSlug) {
    const school = await School.findOne({ slug: schoolSlug.toLowerCase() }).select('_id');
    if (!school) {
      await dummyVerify(password);
      throw invalidCredentials();
    }
    query.schoolId = school._id;
  }

  const candidates = await User.find(query).select('+passwordHash');

  if (candidates.length === 0) {
    // Spend comparable time so timing does not reveal that no account exists.
    await dummyVerify(password);
    await registerFailedAttempt(identifier, null, req);
    throw invalidCredentials();
  }

  if (candidates.length > 1) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'This email is registered at more than one school. Please choose a school to continue.',
      { details: { requiresSchoolSelection: true } },
    );
  }

  const user = candidates[0];
  await assertNotLocked(identifier, user, req);

  if (!user.passwordHash) {
    // A Google-only account. Say so without confirming the address exists.
    await dummyVerify(password);
    throw invalidCredentials();
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    await registerFailedAttempt(identifier, user, req);
    throw invalidCredentials();
  }

  /*
   * PENDING_INVITE is allowed through: a first sign-in on a temporary password
   * is exactly what that status describes. What stops such a session doing
   * anything is `mustChangePassword` and the middleware that reads it, not this
   * check. INACTIVE and SUSPENDED are refused here as before.
   */
  if (user.status !== USER_STATUS.ACTIVE && user.status !== USER_STATUS.PENDING_INVITE) {
    throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE, 'This account is not active.');
  }

  // Transparently upgrade a hash made under weaker parameters.
  if (needsRehash(user.passwordHash)) {
    await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
  }

  await clearFailedAttempts(identifier, user);
  return finishLogin(user, req, { deviceId });
}

/** Shared tail of every successful sign-in. */
async function finishLogin(user, req, { deviceId } = {}) {
  const school = user.schoolId ? await School.findById(user.schoolId) : null;

  if (school && !school.isOperational()) {
    throw new AppError(
      ERROR_CODES.SUBSCRIPTION_INACTIVE,
      'This school account is not currently active. Please contact your administrator.',
    );
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        lastLoginAt: new Date(),
        lastLoginIp: req?.ip,
        /*
         * A Google account created by an administrator has no temporary
         * password to replace, so it is never gated — but it should stop
         * reading "Invited" once somebody has actually used it.
         */
        ...(user.status === USER_STATUS.PENDING_INVITE && !user.mustChangePassword
          ? { status: USER_STATUS.ACTIVE }
          : {}),
      },
    },
  );

  const tokens = await issueSession(user, req, { deviceId });

  await recordAudit({
    action: AUDIT_ACTION.USER_LOGIN,
    req,
    actor: { id: user._id, fullName: user.fullName, role: user.role, schoolId: user.schoolId },
    schoolId: user.schoolId,
    context: { provider: user.googleSub ? AUTH_PROVIDER.GOOGLE : AUTH_PROVIDER.LOCAL },
  });

  return { ...tokens, user: publicUser(user, school) };
}

/* -------------------------------------------------------------------------- */
/* Google sign-in                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Verify a Google ID token server-side and sign the matching user in.
 *
 * Accounts are never created here. A parent exists because the school enrolled
 * their child; letting anyone with a Google account create a login would be a
 * hole in a product built around knowing exactly who may see a child's location.
 * Google is an authentication method for an existing account, not a way in.
 */
export async function loginWithGoogle({ credential, schoolSlug, deviceId }, req) {
  if (!googleClient) {
    throw new AppError(ERROR_CODES.GOOGLE_AUTH_UNAVAILABLE, 'Google sign-in is not configured.');
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch (err) {
    await recordSecurityEvent({
      event: SECURITY_EVENT.INVALID_TOKEN,
      req,
      detail: { provider: 'google', reason: err.message },
    });
    throw new AppError(ERROR_CODES.GOOGLE_AUTH_FAILED, 'Google sign-in could not be verified.', { cause: err });
  }

  // An unverified Google address proves nothing about who controls it.
  if (!payload?.email || payload.email_verified === false) {
    throw new AppError(ERROR_CODES.GOOGLE_AUTH_FAILED, 'Your Google email address is not verified.');
  }

  const email = payload.email.toLowerCase();

  // Prefer the stable subject claim: a person can change their Google address.
  let user = await User.findOne({ googleSub: payload.sub }).select('+googleSub');

  if (!user) {
    const query = { email };
    if (schoolSlug) {
      const school = await School.findOne({ slug: schoolSlug.toLowerCase() }).select('_id');
      if (school) query.schoolId = school._id;
    }
    const candidates = await User.find(query);

    if (candidates.length === 0) {
      await recordSecurityEvent({
        event: SECURITY_EVENT.LOGIN_FAILED,
        req,
        identifier: email,
        detail: { provider: 'google', reason: 'no matching account' },
      });
      throw new AppError(
        ERROR_CODES.GOOGLE_AUTH_FAILED,
        'No account is registered with that Google address. Please contact your school.',
      );
    }
    if (candidates.length > 1) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        'This email is registered at more than one school. Please choose a school to continue.',
        { details: { requiresSchoolSelection: true } },
      );
    }

    // First Google sign-in for an existing account: link the subject claim.
    user = candidates[0];
    const linkUpdate = { googleSub: payload.sub };
    // Adopt Google's picture only when the account has none of its own.
    if (!user.avatarUrl && payload.picture) linkUpdate.avatarUrl = payload.picture;

    await User.updateOne(
      { _id: user._id },
      { $set: linkUpdate, $addToSet: { authProviders: AUTH_PROVIDER.GOOGLE } },
    );
  }

  await assertNotLocked(email, user, req);
  /*
   * PENDING_INVITE is allowed through: a first sign-in on a temporary password
   * is exactly what that status describes. What stops such a session doing
   * anything is `mustChangePassword` and the middleware that reads it, not this
   * check. INACTIVE and SUSPENDED are refused here as before.
   */
  if (user.status !== USER_STATUS.ACTIVE && user.status !== USER_STATUS.PENDING_INVITE) {
    throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE, 'This account is not active.');
  }

  return finishLogin(user, req, { deviceId });
}

/* -------------------------------------------------------------------------- */
/* Refresh with rotation and reuse detection                                  */
/* -------------------------------------------------------------------------- */

/** At most this many racing tabs are forgiven per spent token. */
const MAX_TOLERATED_REPLAYS = 5;

/**
 * Is this replay of a spent refresh token a race rather than a theft?
 *
 * Strict single-use assumes one client per family, and a browser is not one:
 * open two tabs, or leave and come back to a tab that wakes alongside a fresh
 * one, and both restore the same session from the same cookie. One wins the
 * rotation; the other presents a token that was spent milliseconds ago. Treating
 * that as theft revokes the family and signs the user out of a site they are
 * sitting in front of — which is the bug this answers.
 *
 * Three conditions, all required:
 *
 *  - the token was spent within the grace window. A thief exfiltrates and uses
 *    it later than this, so detection keeps its teeth where it matters;
 *  - the family still has a live token. After a sign-out or an earlier reuse
 *    detection there is none, so neither can be undone by a stale replay;
 *  - this token has not already been forgiven too often, claimed atomically so
 *    a burst cannot slip past the cap.
 *
 * A tolerated replay mints a *sibling* session in the same family and leaves the
 * winner's token alone. Rotating the winner's session instead would spend a
 * token its tab is still holding, and the logout would simply arrive later.
 */
async function isToleratedReplay(session) {
  const graceMs = env.REFRESH_REUSE_GRACE_SECONDS * 1000;
  if (graceMs === 0) return false;
  if (Date.now() - session.usedAt.getTime() > graceMs) return false;

  const live = await Session.exists({
    familyId: session.familyId,
    usedAt: null,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });
  if (!live) return false;

  const claimed = await Session.findOneAndUpdate(
    { _id: session._id, replayCount: { $lt: MAX_TOLERATED_REPLAYS } },
    { $inc: { replayCount: 1 } },
  );
  return Boolean(claimed);
}

/**
 * Exchange a refresh token for a new pair.
 *
 * If the presented token was already rotated away, the only explanations are
 * theft or a cloned device. The entire family is revoked — every device in that
 * chain is signed out — and a HIGH security event is written.
 */
export async function refresh({ refreshToken, deviceId }, req) {
  if (!refreshToken) {
    throw new AppError(ERROR_CODES.AUTH_REQUIRED, 'No refresh token was supplied.');
  }

  const tokenHash = hashRefreshToken(refreshToken);
  const session = await Session.findOne({ tokenHash });

  if (!session) {
    await recordSecurityEvent({
      event: SECURITY_EVENT.INVALID_TOKEN,
      req,
      detail: { kind: 'refresh', reason: 'unknown token' },
    });
    throw new AppError(ERROR_CODES.TOKEN_INVALID, 'Your session is no longer valid.');
  }

  const replayed = Boolean(session.usedAt);

  if (replayed && !(await isToleratedReplay(session))) {
    await revokeFamily(session.familyId, 'REUSE_DETECTED');
    await recordSecurityEvent({
      event: SECURITY_EVENT.REFRESH_REUSE_DETECTED,
      severity: ERROR_SEVERITY.CRITICAL,
      req,
      userId: session.userId,
      schoolId: session.schoolId,
      detail: { familyId: session.familyId, originallyUsedAt: session.usedAt },
    });
    throw new AppError(
      ERROR_CODES.SESSION_REVOKED,
      'Your session was ended for security reasons. Please sign in again.',
    );
  }

  if (replayed) {
    // Recorded, not alarming: worth seeing if it ever becomes constant, which
    // would mean the client is refreshing in a loop rather than racing once.
    await recordSecurityEvent({
      event: SECURITY_EVENT.REFRESH_RACE_TOLERATED,
      severity: ERROR_SEVERITY.LOW,
      req,
      userId: session.userId,
      schoolId: session.schoolId,
      detail: { familyId: session.familyId, spentAt: session.usedAt },
    });
  }

  /*
   * A token retired by its own rotation carries `revokedAt` with reason
   * ROTATED, so a tolerated replay has to be read past it. Any other reason —
   * a sign-out, an earlier reuse detection, a password change — still refuses.
   */
  const revoked = replayed ? session.revokedReason !== 'ROTATED' : Boolean(session.revokedAt);
  if (revoked || session.expiresAt <= new Date()) {
    throw new AppError(ERROR_CODES.SESSION_REVOKED, 'Your session has ended. Please sign in again.');
  }

  /*
   * PENDING_INVITE must pass, like `login` and `authenticate`. An account part
   * way through its forced password change is a live session, and refusing it
   * here revoked the whole token family — so reloading the page on the
   * change-password screen signed the user out for good.
   */
  const user = await User.findById(session.userId);
  if (!user || (user.status !== USER_STATUS.ACTIVE && user.status !== USER_STATUS.PENDING_INVITE)) {
    await revokeFamily(session.familyId, 'ADMIN_REVOKED');
    throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE, 'This account is not active.');
  }

  /*
   * Retire the presented token before minting its replacement. A replayed one
   * is already retired, and re-stamping it would slide the grace window forward
   * on every replay, which is the one thing the window must not do.
   *
   * The claim is conditional on `usedAt` still being null, and that condition
   * is the whole point. Reading the session and then saving it is a
   * read-modify-write across two round trips: two refreshes arriving inside
   * that gap both saw an unspent token, both passed the `replayed` check above,
   * and both rotated it — forking the family into two live chains. The browser
   * keeps only the last cookie it was handed, so the other chain was orphaned
   * on the spot, and whichever tab still held it was signed out for theft the
   * next time it refreshed. That is a legitimate user being logged out of a
   * site they are sitting in front of, which is precisely what the grace window
   * exists to prevent — it just never got the chance, because nothing was ever
   * recorded as a replay.
   *
   * Losing this claim is therefore a race, not a theft, and is always
   * forgiven: we read `usedAt` as null microseconds ago, so the token was live
   * when this request presented it. A stolen token is spent long before it is
   * replayed, so it arrives with `usedAt` already set and goes down the strict
   * path above with its teeth intact.
   */
  let lostRotationRace = false;

  /*
   * Retiring the old token and minting its replacement are **one commit**.
   *
   * They used to be two writes. If the first succeeded and the second did not
   * — a dropped connection, a database that stopped answering for nine
   * seconds, which is a thing that happens — the family was left with its
   * token spent and no successor. The client never received a new cookie, so
   * it still held the old one, and its next refresh was a replay against a
   * family with nothing live in it. `isToleratedReplay` requires a live
   * token, by design, so that replay was recorded as **theft**: a CRITICAL
   * security event, the whole family revoked, and a user signed out of a site
   * they were sitting in front of. An outage three seconds earlier became an
   * alert saying somebody had stolen a token.
   *
   * Atomically, there are only two outcomes and both are safe. Either both
   * writes land — and a replay inside the grace window finds the live
   * successor and is forgiven — or neither does, the presented token is still
   * valid, and the client's retry simply works.
   */
  const tokens = await inTransaction(async (mongoSession) => {
    if (!replayed) {
      const now = new Date();

      /*
       * `revokedAt: null` as well, so a sign-out landing in the same instant
       * wins. Claiming on `usedAt` alone would let a refresh already in flight
       * mint a successor out of a session the user had just ended, and a logout
       * that does not log the user out is the worse of the two failures.
       */
      const claimed = await Session.findOneAndUpdate(
        { _id: session._id, usedAt: null, revokedAt: null },
        { $set: { usedAt: now, revokedAt: now, revokedReason: 'ROTATED' } },
        mongoSession ? { session: mongoSession } : {},
      );

      if (!claimed) {
        // Losing the claim means someone else got there first. Which of the two
        // it was decides whether this is a race to forgive or an ended session.
        const current = await Session.findById(session._id)
          .select('usedAt revokedReason')
          .lean();

        if (current && !current.usedAt) {
          throw new AppError(
            ERROR_CODES.SESSION_REVOKED,
            'Your session has ended. Please sign in again.',
          );
        }

        lostRotationRace = true;
      }
    }

    return issueSession(user, req, {
      familyId: session.familyId,
      previousTokenHash: tokenHash,
      deviceId: deviceId ?? session.device?.deviceId,
      mongoSession,
    });
  });

  /*
   * Outside the commit: it is an observation about what happened, not part of
   * what happened, and a log write must never be able to roll back a rotation.
   */
  if (lostRotationRace) {
    await recordSecurityEvent({
      event: SECURITY_EVENT.REFRESH_RACE_TOLERATED,
      severity: ERROR_SEVERITY.LOW,
      req,
      userId: session.userId,
      schoolId: session.schoolId,
      detail: { familyId: session.familyId, reason: 'concurrent rotation' },
    });
  }

  const school = user.schoolId ? await School.findById(user.schoolId) : null;
  return { ...tokens, user: publicUser(user, school) };
}

/* -------------------------------------------------------------------------- */
/* Revocation                                                                 */
/* -------------------------------------------------------------------------- */

export async function revokeFamily(familyId, reason = 'LOGOUT') {
  await Session.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
}

/** Sign out the current device only. */
export async function logout({ refreshToken }, req) {
  if (!refreshToken) return { ok: true };

  const session = await Session.findOne({ tokenHash: hashRefreshToken(refreshToken) });
  if (session) {
    await revokeFamily(session.familyId, 'LOGOUT');
    await recordAudit({
      action: AUDIT_ACTION.USER_LOGOUT,
      req,
      schoolId: session.schoolId,
      context: { familyId: session.familyId },
    });
  }
  return { ok: true };
}

/**
 * Sign out everywhere. Bumping `tokensValidFrom` kills access tokens already in
 * flight too, which is the whole point when a device has been lost.
 */
export async function logoutAll(userId, req) {
  await Session.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'LOGOUT_ALL' } },
  );
  await User.updateOne({ _id: userId }, { $set: { tokensValidFrom: new Date() } });

  await recordAudit({ action: AUDIT_ACTION.SESSIONS_REVOKED, req, target: { type: 'User', id: userId } });
  return { ok: true };
}

/** The device list shown on the profile screen. */
export async function listSessions(userId, currentSessionId) {
  const sessions = await Session.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ lastUsedAt: -1 })
    .lean();

  return sessions.map((s) => ({
    id: String(s._id),
    current: String(s._id) === String(currentSessionId),
    device: s.device?.label ?? s.device?.userAgent ?? 'Unknown device',
    deviceId: s.device?.deviceId ?? null,
    ip: s.ip,
    issuedAt: s.issuedAt,
    lastUsedAt: s.lastUsedAt,
    expiresAt: s.expiresAt,
  }));
}

export async function revokeSession(userId, sessionId, req) {
  const session = await Session.findOne({ _id: sessionId, userId });
  if (!session) throw new AppError(ERROR_CODES.NOT_FOUND, 'Session was not found.');

  await revokeFamily(session.familyId, 'ADMIN_REVOKED');
  await recordAudit({
    action: AUDIT_ACTION.SESSIONS_REVOKED,
    req,
    target: { type: 'Session', id: session._id },
  });
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Password change                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Changing a password ends every other session. Someone who changes it because
 * they suspect compromise expects the intruder to be logged out.
 */
export async function changePassword({ userId, currentPassword, newPassword }, req) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw new AppError(ERROR_CODES.NOT_FOUND, 'Account was not found.');

  if (user.passwordHash && !(await verifyPassword(currentPassword, user.passwordHash))) {
    await recordSecurityEvent({
      event: SECURITY_EVENT.LOGIN_FAILED,
      req,
      userId: user._id,
      detail: { action: 'changePassword' },
    });
    throw invalidCredentials('Your current password is incorrect.');
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash: await hashPassword(newPassword),
        tokensValidFrom: new Date(),
        // The only place either of these is cleared. An account that has chosen
        // its own password is no longer pending and no longer gated.
        mustChangePassword: false,
        status: USER_STATUS.ACTIVE,
      },
    },
  );

  await Session.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' } },
  );

  await recordAudit({ action: AUDIT_ACTION.USER_UPDATED, req, context: { change: 'password' } });
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Account creation (used by the seeder and by admin user management)          */
/* -------------------------------------------------------------------------- */

export async function createUser(
  { schoolId, role, email, password, firstName, lastName, phone, contractorId, staffId, childStudentIds },
  { session } = {},
) {
  if (role !== ROLES.SYSTEM_ADMIN && !schoolId) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'A school is required for this role.');
  }

  const doc = {
    schoolId: role === ROLES.SYSTEM_ADMIN ? null : schoolId,
    role,
    email: email.toLowerCase(),
    firstName,
    lastName,
    phone,
    contractorId: contractorId ?? null,
    staffId: staffId ?? null,
    childStudentIds: childStudentIds ?? [],
    passwordHash: password ? await hashPassword(password) : undefined,
    authProviders: password ? [AUTH_PROVIDER.LOCAL] : [],
    status: USER_STATUS.ACTIVE,
  };

  const [created] = await User.create([doc], session ? { session } : {});
  return created;
}

export const isGoogleEnabled = () => Boolean(googleClient);

export default {
  login,
  loginWithGoogle,
  refresh,
  logout,
  logoutAll,
  listSessions,
  revokeSession,
  changePassword,
  createUser,
  publicUser,
  isGoogleEnabled,
};
