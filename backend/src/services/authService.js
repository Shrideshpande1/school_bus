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
async function issueSession(user, req, { familyId, previousTokenHash = null, deviceId } = {}) {
  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await Session.create({
    userId: user._id,
    schoolId: user.schoolId ?? null,
    familyId: familyId ?? generateFamilyId(),
    tokenHash: hashRefreshToken(refreshToken),
    previousTokenHash,
    device: deviceInfoFrom(req, deviceId),
    ip: req?.ip,
    expiresAt,
  });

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

  if (session.usedAt) {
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

  if (session.revokedAt || session.expiresAt <= new Date()) {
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

  // Retire the presented token before minting its replacement.
  session.usedAt = new Date();
  session.revokedAt = new Date();
  session.revokedReason = 'ROTATED';
  await session.save();

  const tokens = await issueSession(user, req, {
    familyId: session.familyId,
    previousTokenHash: tokenHash,
    deviceId: deviceId ?? session.device?.deviceId,
  });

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
