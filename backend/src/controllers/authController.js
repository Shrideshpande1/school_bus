/**
 * Authentication controller.
 *
 * Thin by design (docs/CODING_STANDARDS.md): read the request, call the service,
 * shape the response. The one piece of real logic here is the refresh cookie,
 * which is an HTTP concern and so belongs at this layer.
 *
 * Why the refresh token is a cookie and the access token is not: the refresh
 * token is long-lived and worth stealing, so it lives in an httpOnly cookie that
 * JavaScript cannot read. The access token is short-lived and must be attachable
 * to requests from JS, so it is returned in the body and kept in memory.
 */
import * as authService from '../services/authService.js';
import { School } from '../models/School.js';
import { env } from '../config/env.js';
import { ok, created } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/** Scoped to the refresh route: the cookie is never sent with ordinary API calls. */
const cookieOptions = (maxAge) => ({
  httpOnly: true,
  secure: env.cookie.secure,
  sameSite: env.cookie.sameSite,
  domain: env.cookie.domain,
  path: `${env.API_PREFIX}/auth`,
  maxAge,
});

const setRefreshCookie = (res, token) =>
  res.cookie(env.cookie.name, token, cookieOptions(env.cookie.maxAgeMs));

const clearRefreshCookie = (res) => res.clearCookie(env.cookie.name, cookieOptions(0));

/** Split the service result: cookie for the refresh token, body for the rest. */
const sendAuth = (res, result, status = 200) => {
  const { refreshToken, ...body } = result;
  setRefreshCookie(res, refreshToken);
  return status === 201 ? created(res, body) : ok(res, body);
};

export const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, req);
  return sendAuth(res, result);
});

export const loginWithGoogle = asyncHandler(async (req, res) => {
  const result = await authService.loginWithGoogle(req.body, req);
  return sendAuth(res, result);
});

export const refresh = asyncHandler(async (req, res) => {
  // Accept the token from the body as well, for native clients without cookies.
  const refreshToken = req.cookies?.[env.cookie.name] ?? req.body?.refreshToken;
  const result = await authService.refresh({ refreshToken, deviceId: req.body?.deviceId }, req);
  return sendAuth(res, result);
});

export const logout = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.[env.cookie.name] ?? req.body?.refreshToken;
  await authService.logout({ refreshToken }, req);
  clearRefreshCookie(res);
  return ok(res, { ok: true });
});

export const logoutAll = asyncHandler(async (req, res) => {
  await authService.logoutAll(req.user.id, req);
  clearRefreshCookie(res);
  return ok(res, { ok: true });
});

/**
 * The signed-in principal, their effective permissions and the resolved tenant.
 *
 * The frontend calls this immediately after sign-in and after every session
 * restore, and renders its navigation from the permissions — so this is the one
 * place the UI learns what it may show. The server still checks every
 * permission on every request (ADR-009).
 */
export const me = asyncHandler(async (req, res) => {
  // Loaded here rather than carried on the token: a school renamed or suspended
  // mid-session should be reflected on the next request, not the next sign-in.
  const school = req.user.schoolId ? await School.findById(req.user.schoolId) : null;

  return ok(res, {
    user: authService.publicUser(req.userDoc, school),
    permissions: [...req.user.permissions],
    tenant: req.tenant ?? null,
  });
});

export const listSessions = asyncHandler(async (req, res) =>
  ok(res, await authService.listSessions(req.user.id, req.user.sessionId)),
);

export const revokeSession = asyncHandler(async (req, res) =>
  ok(res, await authService.revokeSession(req.user.id, req.params.sessionId, req)),
);

export const changePassword = asyncHandler(async (req, res) => {
  await authService.changePassword({ userId: req.user.id, ...req.body }, req);
  clearRefreshCookie(res);
  return ok(res, { ok: true, message: 'Password changed. Please sign in again.' });
});

/**
 * What the login screen needs before anyone has signed in: whether to render the
 * Google button at all. Public, and deliberately says nothing about which
 * accounts exist.
 */
export const authConfig = asyncHandler((_req, res) =>
  ok(res, {
    googleEnabled: authService.isGoogleEnabled(),
    googleClientId: authService.isGoogleEnabled() ? env.GOOGLE_CLIENT_ID : null,
    passwordMinLength: 12,
  }),
);

export default { login, loginWithGoogle, refresh, logout, logoutAll, me, authConfig };
