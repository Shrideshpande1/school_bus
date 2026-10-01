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

/**
 * Give the UI one error shape to render, whatever went wrong. Without this every
 * component ends up reaching into `err.response.data.error.message` and
 * crashing on the network-failure case, where none of that exists.
 */
export function normalizeError(error) {
  const payload = error?.response?.data?.error;

  if (payload) {
    return {
      code: payload.code ?? 'UNKNOWN',
      message: payload.message ?? 'Something went wrong.',
      details: payload.details,
      correlationId: payload.correlationId,
      status: error.response.status,
      fieldErrors: toFieldErrors(payload.details),
    };
  }

  if (error?.code === 'ECONNABORTED') {
    return { code: 'TIMEOUT', message: 'The request took too long. Please try again.', status: 0 };
  }

  return {
    code: 'NETWORK_ERROR',
    message: 'Cannot reach the server. Check your connection and try again.',
    status: 0,
  };
}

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
