/**
 * HTTP test client.
 *
 * Wraps supertest with the app, and gives tests a one-line way to sign in and
 * keep the resulting credentials. The refresh cookie is carried explicitly
 * rather than by a cookie jar, because several tests need to replay an old
 * cookie deliberately.
 */
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { TEST_PASSWORD } from './fixtures.js';

export const app = createApp();
export const api = () => request(app);

export const base = env.API_PREFIX;

/** Extract the refresh cookie value from a response. */
export function refreshCookieFrom(res) {
  const raw = res.headers['set-cookie'] ?? [];
  const cookie = raw.find((c) => c.startsWith(`${env.cookie.name}=`));
  if (!cookie) return null;
  const value = cookie.split(';')[0].split('=').slice(1).join('=');
  return value || null;
}

/**
 * Sign in and return everything a subsequent request needs.
 * @returns {Promise<{accessToken: string, refreshToken: string|null, user: object, res: object}>}
 */
export async function login(email, password = TEST_PASSWORD, extra = {}) {
  const res = await api()
    .post(`${base}/auth/login`)
    .send({ email, password, ...extra });

  return {
    res,
    accessToken: res.body?.data?.accessToken ?? null,
    refreshToken: refreshCookieFrom(res),
    user: res.body?.data?.user ?? null,
  };
}

/** `authed(token).get('/buses')` — attaches the bearer header for you. */
export const authed = (token) => {
  const withAuth = (method) => (path) =>
    api()[method](path.startsWith('/api') ? path : `${base}${path}`).set('Authorization', `Bearer ${token}`);

  return {
    get: withAuth('get'),
    post: withAuth('post'),
    patch: withAuth('patch'),
    put: withAuth('put'),
    delete: withAuth('delete'),
  };
};

export const cookieHeader = (refreshToken) => `${env.cookie.name}=${refreshToken}`;
