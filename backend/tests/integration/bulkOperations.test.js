/**
 * Bulk operations (`SA-14`).
 *
 * The row sat pending against "needs the upload seam of `PL-27`", and the
 * seam turned out to be the wrong answer: an operator suspending eleven
 * schools at the end of a billing cycle is not uploading a file, they are
 * ticking rows in a list they are already looking at.
 *
 * What matters about a bulk endpoint is everything it would be tempting to
 * skip in the name of being bulk:
 *
 *   **It is a loop, not an `updateMany`.** One query would be faster and
 *   would route around the audit row per school, the suspension timestamp,
 *   the reason, and the clearing of both on reinstatement. The tests below
 *   check the side effects, not the status field, because the status field
 *   is the one thing `updateMany` would get right.
 *
 *   **One school's failure is not the batch's.** A school deleted between
 *   loading the list and pressing the button is an ordinary race.
 *
 *   **There is no "every school" switch.** A bulk endpoint that accepts one
 *   is a keystroke away from suspending the entire customer base.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createSchool,
  models,
} from '../helpers/fixtures.js';
import { AUDIT_ACTION, SCHOOL_STATUS } from '../../src/constants/domain.js';
import { MAX_BULK_SCHOOLS } from '../../src/services/platformService.js';

let fx;
let ops;
let adminA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  adminA = authed((await login('admin@alpha.test')).accessToken);
});

const bulk = (body) => ops.patch('/platform/schools/bulk-status').send(body);
const bothSchools = () => [String(fx.schoolA._id), String(fx.schoolB._id)];

/* ========================================================================== */

describe('applying one change to several schools', () => {
  it('changes every school named', async () => {
    const res = await bulk({
      schoolIds: bothSchools(),
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid past the grace period.',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ requested: 2, changed: 2, failed: 0 });

    const schools = await models.School.find({}).lean();
    expect(schools.every((s) => s.status === SCHOOL_STATUS.SUSPENDED)).toBe(true);
  });

  /**
   * The test that would pass against `updateMany` and should not. The status
   * is the easy part; the reason and the timestamp are what make a suspension
   * answerable six months later.
   */
  it('records the reason and the timestamp on each school, not just the status', async () => {
    await bulk({
      schoolIds: bothSchools(),
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid past the grace period.',
    });

    const schools = await models.School.find({}).lean();

    for (const school of schools) {
      expect(school.suspendedReason).toBe('Invoices unpaid past the grace period.');
      expect(school.suspendedAt).toBeTruthy();
    }
  });

  /** A school that is active must not keep a reason from six months ago. */
  it('clears the suspension when schools are reinstated', async () => {
    await bulk({
      schoolIds: bothSchools(),
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid.',
    });

    await bulk({ schoolIds: bothSchools(), status: SCHOOL_STATUS.ACTIVE });

    const schools = await models.School.find({}).lean();

    for (const school of schools) {
      expect(school.status).toBe(SCHOOL_STATUS.ACTIVE);
      expect(school.suspendedReason).toBeNull();
      expect(school.suspendedAt).toBeNull();
    }
  });

  /**
   * Each school keeps its own audit row — a school asking "when were we
   * suspended and why" must find the answer in its own trail, not in a
   * platform batch record it cannot see. The batch row is additional.
   */
  it('writes one audit row per school and one for the batch', async () => {
    await bulk({
      schoolIds: bothSchools(),
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid.',
    });

    const perSchool = await models.AuditLog.find({
      action: AUDIT_ACTION.SCHOOL_UPDATED,
      schoolId: { $ne: null },
    }).lean();

    const batch = await models.AuditLog.find({ action: 'SCHOOLS_BULK_UPDATED' }).lean();

    expect(perSchool).toHaveLength(2);
    expect(batch).toHaveLength(1);
    expect(batch[0].schoolId).toBeNull();
    expect(batch[0].context).toMatchObject({ requested: 2, changed: 2 });
  });

  it('carries the before and after status in each school’s own row', async () => {
    await bulk({
      schoolIds: [String(fx.schoolA._id)],
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid.',
    });

    const row = await models.AuditLog.findOne({
      action: AUDIT_ACTION.SCHOOL_UPDATED,
      schoolId: fx.schoolA._id,
    }).lean();

    expect(row.changes.status).toMatchObject({ from: 'ACTIVE', to: 'SUSPENDED' });
  });
});

/* ========================================================================== */

describe('when one of them cannot be changed', () => {
  it('changes the others and reports the one that failed', async () => {
    const gone = await createSchool({ name: 'Deleted School' });
    await models.School.deleteOne({ _id: gone._id });

    const res = await bulk({
      schoolIds: [String(fx.schoolA._id), String(gone._id)],
      status: SCHOOL_STATUS.SUSPENDED,
      reason: 'Invoices unpaid.',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ requested: 2, changed: 1, failed: 1 });

    const failed = res.body.data.results.find((r) => !r.changed);
    expect(failed.failureReason).toBeTruthy();

    const alpha = await models.School.findById(fx.schoolA._id).lean();
    expect(alpha.status).toBe(SCHOOL_STATUS.SUSPENDED);
  });
});

/* ========================================================================== */

describe('a hostile caller', () => {
  it('refuses a school administrator', async () => {
    const res = await adminA
      .patch('/platform/schools/bulk-status')
      .send({ schoolIds: bothSchools(), status: SCHOOL_STATUS.SUSPENDED, reason: 'x' });

    expect(res.status).toBe(403);

    const schools = await models.School.find({}).lean();
    expect(schools.every((s) => s.status === SCHOOL_STATUS.ACTIVE)).toBe(true);
  });

  it('refuses an unauthenticated caller', async () => {
    const res = await authed('not-a-token')
      .patch('/platform/schools/bulk-status')
      .send({ schoolIds: bothSchools(), status: SCHOOL_STATUS.ACTIVE });

    expect(res.status).toBe(401);
  });

  /**
   * Eleven schools suspended with no reason recorded is eleven times the
   * problem, not a smaller one. The single-school route has always demanded
   * a reason; the bulk one must not be the way around it.
   */
  it('refuses a suspension with no reason', async () => {
    const res = await bulk({ schoolIds: bothSchools(), status: SCHOOL_STATUS.SUSPENDED });

    expect(res.status).toBe(422);

    const schools = await models.School.find({}).lean();
    expect(schools.every((s) => s.status === SCHOOL_STATUS.ACTIVE)).toBe(true);
  });

  it('refuses an empty list rather than treating it as everybody', async () => {
    expect((await bulk({ schoolIds: [], status: SCHOOL_STATUS.SUSPENDED, reason: 'x' })).status).toBe(
      422,
    );
  });

  /** There is no "all schools" switch, and a missing list is not one. */
  it('refuses a request with no list at all', async () => {
    const res = await bulk({ status: SCHOOL_STATUS.SUSPENDED, reason: 'x' });

    expect(res.status).toBe(422);

    const schools = await models.School.find({}).lean();
    expect(schools.every((s) => s.status === SCHOOL_STATUS.ACTIVE)).toBe(true);
  });

  it('refuses more schools than the limit', async () => {
    const ids = Array.from(
      { length: MAX_BULK_SCHOOLS + 1 },
      () => '6aee1d9011ebd0e0bb8e3385',
    );

    expect((await bulk({ schoolIds: ids, status: SCHOOL_STATUS.ACTIVE })).status).toBe(422);
  });

  it('refuses a status that is not one', async () => {
    expect((await bulk({ schoolIds: bothSchools(), status: 'DELETED' })).status).toBe(422);
  });

  /**
   * The literal path has to win over `/schools/:schoolId/status`. It does
   * today because `bulk-status` is not an object id — which is exactly the
   * sort of thing that stops being true when somebody loosens a validator.
   */
  it('is matched as its own route and not as a school id', async () => {
    const res = await bulk({ schoolIds: [String(fx.schoolA._id)], status: SCHOOL_STATUS.ACTIVE });

    expect(res.status).toBe(200);
    expect(res.body.data.requested).toBe(1);
  });
});
