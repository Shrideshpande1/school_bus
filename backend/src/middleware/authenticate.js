/**
 * Authentication.
 *
 * Establishes *who* is making the request. It does not decide what they may do —
 * that is `authorize()` — and it does not decide which school's data they see —
 * that is `resolveTenant()`. Keeping the three separate is what makes each one
 * small enough to audit.
 *
 * The user is loaded from the database on every request rather than trusted from
 * the token. A deactivated account or a revoked session then stops working
 * immediately, instead of lingering until the access token expires.
 */
import { User } from '../models/User.js';
import { verifyAccessToken, bearerToken } from '../services/tokenService.js';
import { securityEvent } from '../services/auditService.js';
import { AppError, authRequired } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { SECURITY_EVENT, USER_STATUS } from '../constants/domain.js';
import { permissionsForRole } from '../constants/roles.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Effective permissions: the role's set, plus per-user grants, minus per-user
 * denials. Denials win, so revoking a capability from one person cannot be
 * undone by a grant elsewhere.
 */
export function effectivePermissions(user) {
  const denied = new Set(user.deniedPermissions ?? []);
  const granted = new Set([...permissionsForRole(user.role), ...(user.extraPermissions ?? [])]);
  for (const p of denied) granted.delete(p);
  return granted;
}

/** Shapes the authenticated principal attached to the request. */
const toPrincipal = (user, claims) => ({
  id: String(user._id),
  publicId: user.publicId,
  email: user.email,
  fullName: user.fullName,
  role: user.role,
  schoolId: user.schoolId ? String(user.schoolId) : null,
  contractorId: user.contractorId ? String(user.contractorId) : null,
  staffId: user.staffId ? String(user.staffId) : null,
  childStudentIds: (user.childStudentIds ?? []).map(String),
  permissions: effectivePermissions(user),
  sessionId: claims.sess ?? null,
  status: user.status,
  mustChangePassword: Boolean(user.mustChangePassword),
});

export const authenticate = asyncHandler(async (req, _res, next) => {
  const token = bearerToken(req);
  if (!token) throw authRequired();

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch (err) {
    // Expiry is routine; a malformed or forged token is not.
    if (err.code === ERROR_CODES.TOKEN_INVALID) {
      securityEvent({ event: SECURITY_EVENT.INVALID_TOKEN, req, detail: { reason: err.message } });
    }
    throw err;
  }

  const user = await User.findById(claims.sub);
  if (!user) {
    securityEvent({ event: SECURITY_EVENT.INVALID_TOKEN, req, detail: { reason: 'user not found' } });
    throw new AppError(ERROR_CODES.TOKEN_INVALID, 'Invalid authentication token.');
  }

  /*
   * PENDING_INVITE is a live account that has not yet replaced the password its
   * administrator typed. It authenticates; `requirePasswordChange` is what stops
   * it reaching anything other than the change itself.
   */
  if (user.status !== USER_STATUS.ACTIVE && user.status !== USER_STATUS.PENDING_INVITE) {
    throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE, 'This account is not active.');
  }
  if (user.isLocked) {
    throw new AppError(ERROR_CODES.ACCOUNT_LOCKED, 'This account is temporarily locked.');
  }

  /**
   * Password changes and "log out everywhere" bump `tokensValidFrom`, which
   * invalidates access tokens already in flight. Without this, a stolen token
   * would keep working for its full lifetime after the user reacted to the theft.
   */
  // `ims` is millisecond-precise; `iat` is the second-granularity fallback.
  const issuedAtMs = claims.ims ?? claims.iat * 1000;
  if (user.tokensValidFrom && issuedAtMs < user.tokensValidFrom.getTime()) {
    throw new AppError(ERROR_CODES.SESSION_REVOKED, 'Your session is no longer valid.');
  }

  /**
   * The role in the token must still match the account. A promotion or demotion
   * between issue and use means the token describes a user who no longer exists
   * in that form.
   */
  if (claims.role !== user.role) {
    throw new AppError(ERROR_CODES.SESSION_REVOKED, 'Your access level has changed. Please sign in again.');
  }

  req.user = toPrincipal(user, claims);
  req.userDoc = user;
  req.log = req.log?.child({ userId: req.user.id, role: req.user.role });

  next();
});

/**
 * Blocks an account still on its administrator-issued password.
 *
 * Mounted once, immediately after `authenticate` in the app chain, so it
 * protects every route rather than the ones somebody remembered. A handful of
 * auth routes are exempt because without them the account could never recover:
 * it has to be able to read who it is, change the password, and sign out.
 *
 * This is the enforcement; the `mustChangePassword` flag on the user object is
 * only so the client can route straight to the screen instead of discovering it
 * by collecting a 403 on everything.
 */
const PASSWORD_CHANGE_EXEMPT = new Set([
  'GET:/auth/me',
  'POST:/auth/change-password',
  'POST:/auth/logout',
  'POST:/auth/logout-all',
  'POST:/auth/refresh',
]);

export const requirePasswordChange = (req, _res, next) => {
  if (!req.user?.mustChangePassword) return next();

  // Compare against the path within the API, not the full URL.
  const path = req.path.replace(/\/+$/, '') || '/';
  if (PASSWORD_CHANGE_EXEMPT.has(`${req.method}:${path}`)) return next();

  return next(
    new AppError(
      ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
      'Choose a new password before continuing.',
    ),
  );
};

/**
 * Attaches the principal when a valid token is present, and continues
 * unauthenticated otherwise — including when the token is expired or forged.
 *
 * Swallowing the failure is the point. This runs ahead of the rate limiter so
 * limits can be keyed per user rather than per shared school-office IP, and it
 * must not reject anything on its own: a client holding a stale access token has
 * to be able to reach `/auth/refresh` and `/auth/login` to recover. Routes that
 * require a session use `authenticate`, which reports the real reason.
 */
export const optionalAuthenticate = (req, res, next) => {
  if (!bearerToken(req)) return next();
  // Swallow the outcome either way: success attaches req.user, failure is ignored.
  return authenticate(req, res, () => next());
};

/**
 * The same principal, for an authentication path that is not a bearer token.
 *
 * Exported so the signed download link (`PL-27`) builds *this* principal
 * rather than a looser one of its own. A second notion of "who is signed in"
 * is a second place for a permission check to be subtly weaker, and the one
 * it would be weaker for is a link to a child's document.
 *
 * It refuses an account that is not usable, for the same reasons `authenticate`
 * does — a link issued on Monday must stop working when the account is
 * suspended on Tuesday.
 */
export function principalFromUser(user) {
  if (!user) return null;
  if (user.status !== USER_STATUS.ACTIVE && user.status !== USER_STATUS.PENDING_INVITE) return null;
  if (user.isLocked) return null;

  return toPrincipal(user, {});
}

export default authenticate;
