/**
 * Staying signed in.
 *
 * A user reported being signed out while using the site. Two causes; this
 * covers the client's half, which is the one a unit test can reach.
 *
 * The rule being tested is a distinction the old code did not draw: *the server
 * said no* and *the server said nothing* are not the same answer. Only the
 * first means the session is over. The second means we could not ask — a laptop
 * waking before its network, an API restart, a dropped tunnel — and discarding
 * a probably-valid session over it is what put people on the login screen.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { configureStore } from '@reduxjs/toolkit';

import { api, refreshClient, clearAccessToken } from '../src/api/client.js';
import authReducer, { restoreSession } from '../src/store/authSlice.js';

const makeStore = () => configureStore({ reducer: { auth: authReducer } });

let onApi;
let onRefresh;

beforeEach(() => {
  clearAccessToken();
  onApi = new MockAdapter(api);
  onRefresh = new MockAdapter(refreshClient);
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

/** The retry backoff is real time; let it elapse instantly. */
const run = async (store) => {
  const pending = store.dispatch(restoreSession());
  await vi.advanceTimersByTimeAsync(10_000);
  return pending;
};

describe('restoring a session', () => {
  it('signs the user in when the cookie is still good', async () => {
    onRefresh.onPost('/auth/refresh').reply(200, { data: { accessToken: 'fresh' } });
    onApi.onGet('/auth/me').reply(200, {
      data: { user: { email: 'a@b.test' }, permissions: ['bus.view'], tenant: null },
    });

    const store = makeStore();
    await run(store);

    expect(store.getState().auth.status).toBe('authenticated');
  });

  it('signs the user out when the server says the session is over', async () => {
    onRefresh.onPost('/auth/refresh').reply(401, {
      error: { code: 'SESSION_REVOKED', message: 'Your session has ended.' },
    });

    const store = makeStore();
    await run(store);

    expect(store.getState().auth.status).toBe('unauthenticated');
  });

  /** The reported bug: a dropped connection is not an answer about the session. */
  it('holds the session when the server cannot be reached', async () => {
    onRefresh.onPost('/auth/refresh').networkError();

    const store = makeStore();
    await run(store);

    const { status, error } = store.getState().auth;
    expect(status).toBe('unreachable');
    expect(status).not.toBe('unauthenticated');
    expect(error?.transient).toBe(true);
  });

  it('retries a few times before giving up on an unreachable server', async () => {
    onRefresh.onPost('/auth/refresh').networkError();

    const store = makeStore();
    await run(store);

    // One attempt plus the three backoff retries.
    expect(onRefresh.history.post.filter((r) => r.url === '/auth/refresh')).toHaveLength(4);
  });

  it('recovers if the server comes back during the retries', async () => {
    let attempt = 0;
    onRefresh.onPost('/auth/refresh').reply(() => {
      attempt += 1;
      return attempt === 1 ? Promise.reject(new Error('Network Error')) : [200, { data: { accessToken: 't' } }];
    });
    onApi.onGet('/auth/me').reply(200, {
      data: { user: { email: 'a@b.test' }, permissions: [], tenant: null },
    });

    const store = makeStore();
    await run(store);

    expect(store.getState().auth.status).toBe('authenticated');
  });

  /**
   * A 401 is the server answering, so no amount of retrying will change it.
   * Retrying would also add a second failure to the security log.
   */
  it('does not retry a refusal', async () => {
    onRefresh.onPost('/auth/refresh').reply(401, { error: { code: 'TOKEN_INVALID' } });

    const store = makeStore();
    await run(store);

    expect(onRefresh.history.post.filter((r) => r.url === '/auth/refresh')).toHaveLength(1);
  });
});
