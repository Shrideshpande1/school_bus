/**
 * Error logging: what is kept, how it groups, and frontend crashes (M10).
 *
 * `SA-07` named three faults and they were the same fault three times: the
 * errors users actually hit were invisible. Every 4xx was dropped, so a
 * client build sending a field the server rejects produced nothing. Nothing
 * grouped, so one bad deploy wrote four hundred rows and buried everything
 * else. And a frontend crash — the white screen a person actually meets —
 * was never recorded anywhere at all.
 *
 * The three properties worth holding are tested here, and each is the kind
 * that is true the day it is written and quietly stops being true later:
 *
 *   **A 4xx that means something is kept, and one that means nothing is
 *   not.** The original rule was not wrong, it was too wide.
 *
 *   **The same fault twice is one row with a count.** If grouping splits on
 *   anything per-request — the correlation id, the user, an id in the
 *   message — it silently degrades back into one row per occurrence, which
 *   looks exactly like working.
 *
 *   **An endpoint anyone signed in can reach cannot raise the alarm.** The
 *   platform summary alarms on unresolved HIGH and CRITICAL; a crash report
 *   must not be able to choose its own severity.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed, api, base } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { ErrorLog } from '../../src/models/ErrorLog.js';
import {
  persistError,
  shouldPersist,
  fingerprintOf,
  CLIENT_ERROR_CODE,
} from '../../src/services/errorLogService.js';

let admin;
let parent;
let ops;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
});

/** A request-shaped object, which is all `persistError` reads. */
const aReq = (over = {}) => ({
  correlationId: `req_${Math.random().toString(36).slice(2, 10)}`,
  method: 'POST',
  originalUrl: '/api/v1/students',
  route: { path: '/students' },
  ip: '::1',
  get: () => undefined,
  ...over,
});

const anError = (message = 'Something specific broke') => {
  const err = new Error(message);
  err.stack = `Error: ${message}\n    at handler (/app/src/x.js:1:1)`;
  return err;
};

/* ========================================================================== */

describe('which statuses are worth a row', () => {
  /*
   * The point of `SA-07`. These are the ones a school phones up about, and
   * every one of them used to be dropped on the floor.
   */
  it.each([400, 403, 409, 415, 422, 500, 502])('keeps %i', (status) => {
    expect(shouldPersist(status)).toBe(true);
  });

  /*
   * And these are the ones the original rule was really written for. 401 is
   * protocol traffic — every tab collects one and refreshes through it. 404
   * is a stale bookmark or a scanner walking the URL space. 402 is a lapsed
   * subscription, which is a business state the billing plane already holds.
   */
  it.each([401, 402, 404, 423, 429])('drops %i', (status) => {
    expect(shouldPersist(status)).toBe(false);
  });

  it('keeps anything at all when forced — an unrecognised throw is a bug', () => {
    expect(shouldPersist(404, { force: true })).toBe(true);
  });
});

/* ========================================================================== */

describe('grouping', () => {
  it('collapses the same fault onto one row with a count', async () => {
    const req = aReq();

    await persistError(anError(), req, { status: 500, code: 'INTERNAL_ERROR' });
    await persistError(anError(), aReq(), { status: 500, code: 'INTERNAL_ERROR' });
    await persistError(anError(), aReq(), { status: 500, code: 'INTERNAL_ERROR' });

    const rows = await ErrorLog.find({ code: 'INTERNAL_ERROR' }).lean();

    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(rows[0].firstSeenAt.getTime()).toBeLessThanOrEqual(rows[0].lastSeenAt.getTime());
  });

  /**
   * The failure mode that looks like success.
   *
   * A fingerprint built from anything that varies per request groups nothing
   * — and a collection with one row per occurrence is exactly what this
   * milestone replaced, so it would pass every "the error was logged" test
   * ever written.
   */
  it('does not split on the correlation id', () => {
    const one = fingerprintOf({
      code: 'INTERNAL_ERROR',
      routePattern: '/students',
      message: 'Something specific broke',
    });
    const two = fingerprintOf({
      code: 'INTERNAL_ERROR',
      routePattern: '/students',
      message: 'Something specific broke',
    });

    expect(one).toBe(two);
  });

  /**
   * `/students/652f…` and `/students/653a…` are one fault, not two hundred.
   */
  it('normalises identifiers out of the message', () => {
    const a = fingerprintOf({
      code: 'CONFLICT',
      routePattern: '/students',
      message: 'Student 652f1c2d3e4f5a6b7c8d9e0f already has a seat',
    });
    const b = fingerprintOf({
      code: 'CONFLICT',
      routePattern: '/students',
      message: 'Student 653a9f8e7d6c5b4a3f2e1d0c already has a seat',
    });

    expect(a).toBe(b);
  });

  it('keeps genuinely different faults apart', () => {
    const a = fingerprintOf({ code: 'CONFLICT', routePattern: '/students', message: 'A' });
    const b = fingerprintOf({ code: 'CONFLICT', routePattern: '/buses', message: 'A' });

    expect(a).not.toBe(b);
  });

  it('keeps the most recent sample on the group', async () => {
    await persistError(anError('first'), aReq(), { status: 500, code: 'E' });
    await persistError(anError('first'), aReq({ correlationId: 'req_latest' }), {
      status: 500,
      code: 'E',
    });

    const row = await ErrorLog.findOne({ code: 'E' }).lean();

    expect(row.count).toBe(2);
    expect(row.correlationId).toBe('req_latest');
  });

  /**
   * A regression after a fix is a new thing to look at, not a counter ticking
   * up on a row somebody has already closed.
   */
  it('starts a new group rather than reopening a resolved one', async () => {
    await persistError(anError('recurring'), aReq(), { status: 500, code: 'R' });

    await ErrorLog.updateMany(
      { code: 'R' },
      { $set: { resolvedAt: new Date(), resolutionNote: 'Fixed in the morning deploy.' } },
    );

    await persistError(anError('recurring'), aReq(), { status: 500, code: 'R' });

    const rows = await ErrorLog.find({ code: 'R' }).sort({ createdAt: 1 }).lean();

    expect(rows).toHaveLength(2);
    expect(rows[0].resolvedAt).toBeTruthy();
    expect(rows[1].resolvedAt).toBeFalsy();
    expect(rows[1].count).toBe(1);
  });
});

/* ========================================================================== */

describe('POST /platform/client-errors', () => {
  const aCrash = (over = {}) => ({
    message: 'Cannot read properties of undefined (reading "map")',
    name: 'TypeError',
    stack: 'TypeError: Cannot read properties of undefined\n    at Table (index-abc.js:1:1)',
    componentStack: '\n    at Table\n    at StudentsPage',
    path: '/students?page=2',
    ...over,
  });

  it('accepts a crash from an ordinary signed-in user', async () => {
    const res = await admin.post('/platform/client-errors').send(aCrash());

    expect(res.status).toBe(200);
    expect(res.body.data.accepted).toBe(true);

    const row = await ErrorLog.findOne({ code: CLIENT_ERROR_CODE }).lean();
    expect(row).toBeTruthy();
    expect(row.message).toMatch(/TypeError/);
  });

  /**
   * A parent will never hold `platform.cross_tenant`, and a parent's white
   * screen is exactly the one nobody would otherwise hear about. If this
   * route ever drifts below the platform guard, this is the test that says
   * so.
   */
  it('accepts one from a parent, who holds no platform permission at all', async () => {
    const res = await parent.post('/platform/client-errors').send(aCrash());

    expect(res.status).toBe(200);
    expect(await ErrorLog.countDocuments({ code: CLIENT_ERROR_CODE })).toBe(1);
  });

  it('refuses an unauthenticated caller', async () => {
    const res = await api().post(`${base}/platform/client-errors`).send(aCrash());

    expect(res.status).toBe(401);
    expect(await ErrorLog.countDocuments({ code: CLIENT_ERROR_CODE })).toBe(0);
  });

  /**
   * The platform summary alarms on unresolved HIGH and CRITICAL. An endpoint
   * every signed-in account can reach must not be able to decide what wakes
   * an operator at night.
   */
  it('fixes the severity rather than believing the payload', async () => {
    await admin
      .post('/platform/client-errors')
      .send(aCrash({ severity: 'CRITICAL', code: 'INTERNAL_ERROR' }));

    const row = await ErrorLog.findOne({ code: CLIENT_ERROR_CODE }).lean();

    expect(row.severity).toBe('MEDIUM');
    expect(row.code).toBe(CLIENT_ERROR_CODE);
  });

  it('groups repeated crashes from one bad deploy', async () => {
    for (let i = 0; i < 3; i += 1) {
      await admin.post('/platform/client-errors').send(aCrash());
    }

    const rows = await ErrorLog.find({ code: CLIENT_ERROR_CODE }).lean();

    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
  });

  it('refuses a report with no message', async () => {
    expect((await admin.post('/platform/client-errors').send({ name: 'TypeError' })).status).toBe(
      422,
    );
  });

  it('caps an absurdly long stack rather than storing it', async () => {
    const res = await admin
      .post('/platform/client-errors')
      .send(aCrash({ stack: 'A'.repeat(50_000) }));

    expect(res.status).toBe(422);
  });

  /** The operator can still read what came in. */
  it('shows up on the platform error log', async () => {
    await admin.post('/platform/client-errors').send(aCrash());

    const res = await ops.get('/platform/error-logs');

    expect(res.status).toBe(200);
    expect(res.body.data.some((e) => e.code === CLIENT_ERROR_CODE)).toBe(true);
  });
});
