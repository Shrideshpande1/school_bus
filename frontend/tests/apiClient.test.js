/**
 * API client.
 *
 * The behaviour worth testing here is the single-flight refresh. It is not a
 * performance optimisation — it is what stops the app signing its own user out.
 *
 * A dashboard mounts and fires several requests at once. If the access token has
 * just expired they all get a 401 together. Refreshing once per request would
 * rotate the refresh token several times, and because the backend treats a
 * replayed refresh token as theft, every rotation after the first looks like an
 * attack and revokes the whole session. See `backend/src/services/authService.js`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import {
  api,
  refreshClient,
  setAccessToken,
  clearAccessToken,
  getAccessToken,
  setAuthFailureHandler,
  setActiveSchoolId,
  getActiveSchoolId,
  normalizeError,
} from '../src/api/client.js';

let mock;
/** Refresh runs on its own instance, so it needs its own adapter. */
let refreshMock;

beforeEach(() => {
  mock = new MockAdapter(api);
  refreshMock = new MockAdapter(refreshClient);
  clearAccessToken();
  setActiveSchoolId(null);
  setAuthFailureHandler(() => {});
});

describe('access token handling', () => {
  it('attaches the bearer token when one is set', async () => {
    setAccessToken('token-abc');
    mock.onGet('/buses').reply((config) => {
      expect(config.headers.Authorization).toBe('Bearer token-abc');
      return [200, { success: true, data: [] }];
    });

    await api.get('/buses');
  });

  it('sends no Authorization header when signed out', async () => {
    mock.onGet('/auth/config').reply((config) => {
      expect(config.headers.Authorization).toBeUndefined();
      return [200, { success: true, data: {} }];
    });

    await api.get('/auth/config');
  });
});

describe('error normalization', () => {
  it('flattens the API error envelope', () => {
    const normalized = normalizeError({
      response: {
        status: 403,
        data: {
          error: { code: 'TENANT_MISMATCH', message: 'Resource not available.', correlationId: 'req_abc' },
        },
      },
    });

    expect(normalized).toMatchObject({
      code: 'TENANT_MISMATCH',
      message: 'Resource not available.',
      correlationId: 'req_abc',
      status: 403,
    });
  });

  it('turns validation details into a field map a form can apply', () => {
    const normalized = normalizeError({
      response: {
        status: 422,
        data: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid.',
            details: [
              { field: 'email', message: 'Enter a valid email address.' },
              { field: 'password', message: 'Too short.' },
            ],
          },
        },
      },
    });

    expect(normalized.fieldErrors).toEqual({
      email: 'Enter a valid email address.',
      password: 'Too short.',
    });
  });

  /**
   * Idempotency.
   *
   * The response interceptor rejects with a normalized error, and the data
   * hooks normalize again on whatever they catch. Without a guard the second
   * pass sees no `.response` and reports every server error — including a 409
   * the UI needs to act on — as "cannot reach the server". That bug reached a
   * browser before it was caught, which is why it is pinned here.
   */
  it('is idempotent: normalizing an already-normalized error changes nothing', () => {
    const once = normalizeError({
      response: {
        status: 409,
        data: {
          error: {
            code: 'RECONCILIATION_INCOMPLETE',
            message: 'Students are still marked as on board.',
            details: { stillOnboard: [{ name: 'Aarav Deshpande' }] },
          },
        },
      },
    });

    const twice = normalizeError(once);

    expect(twice).toBe(once);
    expect(twice.code).toBe('RECONCILIATION_INCOMPLETE');
    expect(twice.message).toMatch(/still marked as on board/);
    expect(twice.details.stillOnboard).toHaveLength(1);
  });

  it('still reports a genuine network failure after a second pass', () => {
    const once = normalizeError(new Error('boom'));
    expect(normalizeError(once).code).toBe('NETWORK_ERROR');
  });

  it('does not expose its internal marker as an enumerable field', () => {
    const normalized = normalizeError(new Error('boom'));
    expect(Object.keys(normalized)).toEqual(['code', 'message', 'status']);
    expect(JSON.parse(JSON.stringify(normalized))).toEqual({
      code: 'NETWORK_ERROR',
      message: normalized.message,
      status: 0,
    });
  });

  /** A network failure has no response at all — the case most code forgets. */
  it('produces a usable error when the server cannot be reached', () => {
    const normalized = normalizeError(new Error('Network Error'));

    expect(normalized.code).toBe('NETWORK_ERROR');
    expect(normalized.message).toMatch(/connection/i);
    expect(normalized.status).toBe(0);
  });

  it('distinguishes a timeout', () => {
    const normalized = normalizeError({ code: 'ECONNABORTED' });
    expect(normalized.code).toBe('TIMEOUT');
  });
});

describe('silent refresh', () => {
  it('refreshes once and retries the original request', async () => {
    setAccessToken('expired-token');

    let refreshCount = 0;
    refreshMock.onPost('/auth/refresh').reply(() => {
      refreshCount += 1;
      return [200, { success: true, data: { accessToken: 'fresh-token' } }];
    });

    let busCall = 0;
    mock.onGet('/buses').reply(() => {
      busCall += 1;
      return busCall === 1
        ? [401, { success: false, error: { code: 'TOKEN_EXPIRED' } }]
        : [200, { success: true, data: ['bus'] }];
    });

    const res = await api.get('/buses');

    expect(res.data.data).toEqual(['bus']);
    expect(refreshCount).toBe(1);
    expect(getAccessToken()).toBe('fresh-token');
  });

  /**
   * The test that matters: several concurrent 401s must produce exactly one
   * refresh, because a second rotation would be read as token theft.
   */
  it('performs exactly one refresh for several concurrent 401s', async () => {
    setAccessToken('expired-token');

    let refreshCount = 0;
    refreshMock.onPost('/auth/refresh').reply(() => {
      refreshCount += 1;
      return [200, { success: true, data: { accessToken: `fresh-${refreshCount}` } }];
    });

    const seen = {};
    for (const path of ['/buses', '/trips', '/students', '/routes', '/parents']) {
      mock.onGet(path).reply((config) => {
        seen[path] = (seen[path] ?? 0) + 1;
        return config.headers.Authorization === 'Bearer expired-token'
          ? [401, { success: false, error: { code: 'TOKEN_EXPIRED' } }]
          : [200, { success: true, data: path }];
      });
    }

    const results = await Promise.all([
      api.get('/buses'),
      api.get('/trips'),
      api.get('/students'),
      api.get('/routes'),
      api.get('/parents'),
    ]);

    expect(refreshCount).toBe(1);
    expect(results.map((r) => r.data.data)).toEqual([
      '/buses',
      '/trips',
      '/students',
      '/routes',
      '/parents',
    ]);
  });

  /**
   * Only an expired token is worth retrying. A revoked session means refreshing
   * will fail too, and retrying would add a second failure to the security log.
   */
  it('does not attempt a refresh when the session was revoked', async () => {
    setAccessToken('revoked-token');

    let refreshCount = 0;
    refreshMock.onPost('/auth/refresh').reply(() => {
      refreshCount += 1;
      return [200, { success: true, data: { accessToken: 'fresh' } }];
    });
    mock.onGet('/buses').reply(401, { success: false, error: { code: 'SESSION_REVOKED' } });

    await expect(api.get('/buses')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    expect(refreshCount).toBe(0);
  });

  it('does not refresh on a failed sign-in', async () => {
    let refreshCount = 0;
    refreshMock.onPost('/auth/refresh').reply(() => {
      refreshCount += 1;
      return [200, { success: true, data: { accessToken: 'fresh' } }];
    });
    mock.onPost('/auth/login').reply(401, {
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
    });

    await expect(api.post('/auth/login', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(refreshCount).toBe(0);
  });

  it('signs the app out when the refresh itself fails', async () => {
    setAccessToken('expired-token');
    const onFailure = vi.fn();
    setAuthFailureHandler(onFailure);

    refreshMock.onPost('/auth/refresh').reply(401, { success: false, error: { code: 'SESSION_REVOKED' } });
    mock.onGet('/buses').reply(401, { success: false, error: { code: 'TOKEN_EXPIRED' } });

    await expect(api.get('/buses')).rejects.toBeTruthy();

    expect(onFailure).toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
  });

  it('gives up rather than looping when the retry also 401s', async () => {
    setAccessToken('expired-token');

    let busCalls = 0;
    refreshMock.onPost('/auth/refresh').reply(200, { success: true, data: { accessToken: 'fresh' } });
    mock.onGet('/buses').reply(() => {
      busCalls += 1;
      return [401, { success: false, error: { code: 'TOKEN_EXPIRED' } }];
    });

    await expect(api.get('/buses')).rejects.toBeTruthy();

    // The original plus exactly one retry.
    expect(busCalls).toBe(2);
  });
});

/**
 * A system admin's chosen school is persisted in the browser, so it can outlive
 * the school itself — deleted, or the database reseeded under an open tab.
 * Every later request then carries an id the server refuses, **including the
 * one that lists the schools**, so the only control that could fix it is itself
 * broken and the user is stuck until they clear storage by hand.
 */
describe('a stale active school heals itself', () => {
  it('drops the stored school and retries without it', async () => {
    setActiveSchoolId('6abfea56e593c6290752fb64');
    setAccessToken('token');

    let attempts = 0;
    mock.onGet('/buses').reply((config) => {
      attempts += 1;
      if (config.headers['x-school-id']) {
        return [404, { success: false, error: { code: 'TENANT_NOT_FOUND', message: 'gone' } }];
      }
      return [200, { success: true, data: [] }];
    });

    const res = await api.get('/buses');

    expect(attempts).toBe(2);
    expect(res.data.success).toBe(true);
    expect(getActiveSchoolId()).toBeNull();
  });

  it('retries only once, so a persistent failure does not loop', async () => {
    setActiveSchoolId('6abfea56e593c6290752fb64');
    setAccessToken('token');

    let attempts = 0;
    mock.onGet('/buses').reply(() => {
      attempts += 1;
      return [404, { success: false, error: { code: 'TENANT_NOT_FOUND', message: 'gone' } }];
    });

    await expect(api.get('/buses')).rejects.toMatchObject({ code: 'TENANT_NOT_FOUND' });
    expect(attempts).toBe(2);
  });

  /** The reason this keys on the error code rather than the 404. */
  it('leaves the school alone when an ordinary record is missing', async () => {
    setActiveSchoolId('6abfea56e593c6290752fb64');
    setAccessToken('token');

    mock
      .onGet('/students/nope')
      .reply(404, { success: false, error: { code: 'NOT_FOUND', message: 'Student was not found.' } });

    await expect(api.get('/students/nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(getActiveSchoolId()).toBe('6abfea56e593c6290752fb64');
  });

  it('does nothing when no school was being sent', async () => {
    setAccessToken('token');

    let attempts = 0;
    mock.onGet('/platform/summary').reply(() => {
      attempts += 1;
      return [400, { success: false, error: { code: 'TENANT_REQUIRED', message: 'needs a school' } }];
    });

    await expect(api.get('/platform/summary')).rejects.toMatchObject({ code: 'TENANT_REQUIRED' });
    expect(attempts).toBe(1);
  });
});
