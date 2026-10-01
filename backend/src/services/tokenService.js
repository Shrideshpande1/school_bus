/**
 * Access tokens.
 *
 * Short-lived (15 minutes by default) and stateless. They carry only what
 * authorization needs — subject, role, tenant and relationship links — so a
 * token is useful for one purpose and reveals nothing worth stealing on its own.
 *
 * Permissions are deliberately NOT in the token. They are resolved per request
 * from the role matrix, so revoking a permission takes effect immediately rather
 * than whenever the user's current token happens to expire.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';

const ISSUER = 'school-bus-saas';
const AUDIENCE = 'school-bus-api';

/**
 * @param {object} user   a User document
 * @param {object} [opts]
 * @param {string} [opts.sessionId]  ties the access token to a refresh family
 */
export function signAccessToken(user, { sessionId } = {}) {
  const payload = {
    sub: String(user._id ?? user.id),
    role: user.role,
    // Null for SYSTEM_ADMIN, who names a school per request instead.
    sid: user.schoolId ? String(user.schoolId) : null,
    sess: sessionId ? String(sessionId) : undefined,
    /**
     * Issued-at in milliseconds.
     *
     * The standard `iat` claim is whole seconds, which is too coarse to compare
     * against `user.tokensValidFrom`: a token minted in the same second as a
     * password change would look as though it predated it, and the user would be
     * signed out of the session they just created. Conversely a token minted
     * microseconds before a revocation would survive it.
     */
    ims: Date.now(),
  };

  // Relationship scopes, so the common checks need no extra query.
  if (user.contractorId) payload.con = String(user.contractorId);
  if (user.staffId) payload.stf = String(user.staffId);

  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

/**
 * Verify and decode an access token.
 *
 * Expiry is reported as its own code so the client knows to refresh silently
 * rather than bouncing the user to the login screen.
 *
 * @throws {AppError} TOKEN_EXPIRED | TOKEN_INVALID
 */
export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      // Pinned: without this, a token could claim `alg: none`.
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new AppError(ERROR_CODES.TOKEN_EXPIRED, 'Your session has expired.', { cause: err });
    }
    throw new AppError(ERROR_CODES.TOKEN_INVALID, 'Invalid authentication token.', { cause: err });
  }
}

/** Bearer token from the Authorization header, or null. */
export function bearerToken(req) {
  const header = req.get('authorization');
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

/** Seconds until an access token expires, for the client's refresh timer. */
export function accessTokenTtlSeconds() {
  const probe = jwt.sign({}, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_TTL });
  const { exp, iat } = jwt.decode(probe);
  return exp - iat;
}

export default { signAccessToken, verifyAccessToken, bearerToken, accessTokenTtlSeconds };
