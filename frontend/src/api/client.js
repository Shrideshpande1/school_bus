/**
 * HTTP client.
 *
 * One axios instance for the whole app, with silent refresh.
 *
 * The access token lives in memory, never in localStorage: anything readable by
 * JavaScript is readable by injected JavaScript, and this token can see
 * children's live locations. The refresh token is an httpOnly cookie the browser
 * attaches on its own, so this module never handles it.
 *
 * Single-flight refresh
 * ---------------------
 * A dashboard mounts and fires six requests at once. If the token has just
 * expired, all six get a 401 together. Refreshing six times would rotate the
 * token six times — and because rotation treats a replayed token as theft, five
 * of those would look like an attack and revoke the user's whole session.
 *
 * So the first 401 starts one refresh and the rest queue behind it.
 */
import axios from 'axios';

const BASE_URL = import.meta.env.VITE_API_BASE_URL || '';
export const API_PREFIX = '/api/v1';

/**
 * Where Socket.IO should connect.
 *
 * io() with no URL connects to the page's own origin. That is right in
 * development, where the dev server proxies /socket.io to the API, and right
 * behind a single-origin reverse proxy. It is wrong the moment the frontend is
 * served from somewhere else -- a static host, say -- because the sockets then
 * dial the static host, which speaks no websocket, and live tracking fails
 * quietly while every HTTP call keeps working.
 *
 * undefined, not '', so socket.io falls back to its own default.
 */
/*
 * `VITE_SOCKET_URL` exists because the two cannot always share an answer.
 *
 * The refresh token is a cookie, and a cookie sent to a different site than
 * the page is a third-party cookie — blocked outright in Chrome's Incognito
 * and increasingly elsewhere. The symptom is a session that works until the
 * access token expires and then signs the user out on reload, with nothing
 * wrong on the server. The cure is to serve the API from the page's own
 * origin, which a static host does by proxying `/api` to it.
 *
 * A proxy cannot carry the websocket, though. So HTTP goes same-origin and
 * the socket keeps the API's real address — safe, because the handshake
 * authenticates with the access token in `auth.token` and never the cookie.
 */
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || BASE_URL || undefined;

/** Held in a module variable, deliberately not in storage. */
let accessToken = null;

/** Called when refresh fails, so the app can send the user to sign in. */
let onAuthFailure = () => {};

export const setAccessToken = (token) => {
  accessToken = token;
};
export const getAccessToken = () => accessToken;
export const clearAccessToken = () => {
  accessToken = null;
};
export const setAuthFailureHandler = (fn) => {
  onAuthFailure = fn;
};

/* -------------------------------------------------------------------------- */
/* Active school (system admins only)                                    */
/* -------------------------------------------------------------------------- */

/**
 * A system administrator belongs to no school, so every tenant-scoped endpoint
 * needs to be told which one they are acting in. The server accepts that as
 * `x-school-id`, checks the caller holds `platform.cross_tenant`, and writes a
 * security log for every request that uses it.
 *
 * Sending it for anyone else would be pointless and noisy: `resolveTenant`
 * treats a mismatching header as a cross-tenant attempt. So this is set only
 * when a system admin picks a school.
 *
 * Kept in `sessionStorage` rather than memory so a page reload does not drop
 * the operator back out of the tenant they were working in. It is an id they
 * are authorized for and the server audits each use, so it is not a secret in
 * the way the access token is.
 */
const ACTIVE_SCHOOL_KEY = 'schoolbus.activeSchoolId';

let activeSchoolId = (() => {
  try {
    return sessionStorage.getItem(ACTIVE_SCHOOL_KEY);
  } catch {
    // Private browsing and some embedded webviews throw on access.
    return null;
  }
})();

export const getActiveSchoolId = () => activeSchoolId;

export const setActiveSchoolId = (id) => {
  activeSchoolId = id || null;
  try {
    if (activeSchoolId) sessionStorage.setItem(ACTIVE_SCHOOL_KEY, activeSchoolId);
    else sessionStorage.removeItem(ACTIVE_SCHOOL_KEY);
  } catch {
    // Not fatal: the header still works for this page's lifetime.
  }
};

export const api = axios.create({
  baseURL: `${BASE_URL}${API_PREFIX}`,
  // Required for the refresh cookie to be sent.
  withCredentials: true,
  timeout: 20_000,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Bare instance for refresh itself, so its own 401 cannot re-enter the
 * interceptor below and start an infinite refresh loop.
 *
 * Exported so tests can intercept it: it is a second instance, which means
 * mocking `api` alone leaves refresh calls hitting the real network.
 */
export const refreshClient = axios.create({
  baseURL: `${BASE_URL}${API_PREFIX}`,
  withCredentials: true,
  timeout: 20_000,
});

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (activeSchoolId) config.headers['x-school-id'] = activeSchoolId;

  /*
   * Drop params that carry no value.
   *
   * A cleared filter is an empty string in the control's state, and axios
   * serialises that as `?status=` — which the server's zod enum refuses with a
   * 422. So clearing a filter would break the list rather than widen it. One
   * place to strip them, rather than every page remembering to.
   */
  if (config.params) {
    for (const [key, value] of Object.entries(config.params)) {
      if (value === '' || value === null || value === undefined) delete config.params[key];
    }
  }

  return config;
});

/* -------------------------------------------------------------------------- */
/* Single-flight refresh                                                      */
/* -------------------------------------------------------------------------- */

let refreshPromise = null;

async function refreshAccessToken() {
  // Everyone awaits the same in-flight request.
  refreshPromise ??= refreshClient
    .post('/auth/refresh', {})
    .then((res) => {
      const token = res.data?.data?.accessToken ?? null;
      setAccessToken(token);
      return token;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

/** Endpoints whose own 401 must not trigger a refresh attempt. */
const NO_REFRESH = ['/auth/login', '/auth/google', '/auth/refresh', '/auth/logout', '/auth/config'];

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { response, config } = error;

    if (!response) {
      // Network failure or timeout — no response at all.
      return Promise.reject(normalizeError(error));
    }

    const url = config?.url ?? '';
    const isAuthRoute = NO_REFRESH.some((p) => url.includes(p));
    const code = response.data?.error?.code;

    /**
     * Only an expired token is worth retrying. A revoked session or a changed
     * password means refreshing will fail too, and retrying would just add a
     * second failure to the security log.
     */
    const shouldRefresh =
      response.status === 401 &&
      code === 'TOKEN_EXPIRED' &&
      !isAuthRoute &&
      !config?._retried;

    if (shouldRefresh) {
      try {
        const token = await refreshAccessToken();
        if (token) {
          config._retried = true;
          config.headers.Authorization = `Bearer ${token}`;
          return api(config);
        }
      } catch {
        // Fall through to the sign-out path below.
      }
    }

    /**
     * The stored school no longer exists — drop it and retry once.
     *
     * `x-school-id` is persisted so a system admin stays in the tenant they
     * were working in across a reload. That id can outlive the school: it is
     * deleted, or the database is reseeded underneath a browser that still has
     * the tab open. Every subsequent request then carries an id the server
     * refuses, *including the request that lists the schools* — so the one
     * control that could fix it is itself broken, and there is no way out
     * except clearing storage by hand.
     *
     * Clearing it here makes that self-healing: the retry goes out with no
     * tenant header, which for a system admin is the platform plane, which is
     * exactly where they can pick a school again.
     */
    const staleTenant =
      // Keyed on the code, never on the 404 alone: "that student does not
      // exist" is also a 404 and must not drop the tenant.
      (code === 'TENANT_NOT_FOUND' || code === 'TENANT_REQUIRED') &&
      Boolean(config?.headers?.['x-school-id']) &&
      !config?._tenantRetried;

    if (staleTenant) {
      setActiveSchoolId(null);
      config._tenantRetried = true;
      delete config.headers['x-school-id'];
      return api(config);
    }

    if (response.status === 401 && !isAuthRoute) {
      clearAccessToken();
      onAuthFailure(code);
    }

    return Promise.reject(normalizeError(error));
  },
);

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

/** Marks an error this function has already produced. See the note below. */
const NORMALIZED = Symbol.for('schoolbus.normalizedError');

/**
 * Give the UI one error shape to render, whatever went wrong. Without this every
 * component ends up reaching into `err.response.data.error.message` and
 * crashing on the network-failure case, where none of that exists.
 *
 * Idempotent, deliberately. The response interceptor below rejects with a
 * normalized error, and the data hooks call this again on whatever they catch —
 * so without the guard the second pass would see an object with no `.response`
 * and report every server error, including a 409 the UI needs to act on, as
 * "cannot reach the server".
 */
export function normalizeError(error) {
  if (error?.[NORMALIZED]) return error;

  const payload = error?.response?.data?.error;

  if (payload) {
    return mark({
      code: payload.code ?? 'UNKNOWN',
      message: payload.message ?? 'Something went wrong.',
      details: payload.details,
      correlationId: payload.correlationId,
      status: error.response.status,
      fieldErrors: toFieldErrors(payload.details),
    });
  }

  if (error?.code === 'ECONNABORTED') {
    return mark({ code: 'TIMEOUT', message: 'The request took too long. Please try again.', status: 0 });
  }

  return mark({
    code: 'NETWORK_ERROR',
    message: 'Cannot reach the server. Check your connection and try again.',
    status: 0,
  });
}

/** Non-enumerable so the flag never shows up in a log line or a snapshot. */
const mark = (normalized) =>
  Object.defineProperty(normalized, NORMALIZED, { value: true, enumerable: false });

/** Turn the API's validation details into a map React Hook Form can apply. */
function toFieldErrors(details) {
  if (!Array.isArray(details)) return undefined;
  const out = {};
  for (const d of details) {
    if (d?.field && d?.message && !out[d.field]) out[d.field] = d.message;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Unwrap the `{ success, data, meta }` envelope. */
export const unwrap = (response) => response.data?.data;
export const unwrapWithMeta = (response) => ({
  data: response.data?.data,
  meta: response.data?.meta,
});

export { refreshAccessToken };
export default api;
