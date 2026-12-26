/**
 * Platform analytics (`SA-12`).
 *
 * The roadmap row said it plainly: *a school's reports are not the
 * platform's: a cross-tenant view is a different `$match`, a different
 * permission and a different screen.* This file is mostly about the first
 * two, because the third cannot be got wrong silently and those two can.
 *
 * Every aggregation here deliberately omits `schoolId`, which in any other
 * file in this suite would be the bug. So the tests come in pairs:
 *
 *   **It really does add tenants together.** An analytics endpoint that
 *   quietly scoped itself to one school would still return a chart, still
 *   draw, and be wrong in a way nobody notices — the numbers would simply be
 *   smaller than they should be.
 *
 *   **Nobody below the platform can call it.** The same property that makes
 *   it useful makes it the worst possible leak: one request returning every
 *   school's roll size, trip count and revenue.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createTestUser,
  models,
} from '../helpers/fixtures.js';

import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Bus } from '../../src/models/Bus.js';
import { Route } from '../../src/models/Route.js';
import { Invoice } from '../../src/models/Invoice.js';
import { Trip } from '../../src/models/Trip.js';
import { Payment } from '../../src/models/Payment.js';
import { ErrorLog } from '../../src/models/ErrorLog.js';
import { ROLES } from '../../src/constants/roles.js';
import {
  BUS_OWNERSHIP,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  TRIP_STATUS,
  TRIP_TYPE,
} from '../../src/constants/domain.js';
import { publicId, PREFIX } from '../../src/utils/publicId.js';

let fx;
let ops;
let adminA;
let parentA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  adminA = authed((await login('admin@alpha.test')).accessToken);
  parentA = authed((await login('parent@alpha.test')).accessToken);
});

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => new Date(Date.now() - n * DAY);
/** Midnight UTC, which is what `serviceDate` holds. */
const serviceDay = (n) => {
  const d = daysAgo(n);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

/** `n` children in one school, so a roll size is a number we chose. */
async function enrol(schoolId, n, prefix) {
  const klass = await SchoolClass.create({ schoolId, name: `${prefix}-class`, level: 5 });

  await Student.insertMany(
    Array.from({ length: n }, (_, i) => ({
      schoolId,
      admissionNumber: `${prefix}-${i}`,
      firstName: `Child${i}`,
      classId: klass._id,
    })),
  );
}

/**
 * A real bus and a real route, so the trips below are documents the schema
 * would actually accept. The analytics aggregations read only `schoolId`,
 * `serviceDate` and `status`, but building the rows through the models is
 * what makes a field rename show up here as a failure rather than as a chart
 * that quietly reports zero.
 */
async function aFleet(schoolId, prefix) {
  const route = await Route.create({ schoolId, name: `${prefix} route` });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: `${prefix}-1`,
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: `MH-24-${prefix}-1001`,
    chassisNumber: `CHASSIS-${prefix}`,
    capacity: 40,
    defaultRouteId: route._id,
  });

  return { bus, route };
}

function aTrip(
  { schoolId, bus, route },
  dayOffset,
  { status = TRIP_STATUS.COMPLETED, tripType = TRIP_TYPE.MORNING } = {},
) {
  return Trip.create({
    schoolId,
    publicId: publicId(PREFIX.TRIP),
    busId: bus._id,
    routeId: route._id,
    tripType,
    serviceDate: serviceDay(dayOffset),
    status,
  });
}

/* ========================================================================== */
/* It adds tenants together                                                   */
/* ========================================================================== */

describe('the cross-tenant sum', () => {
  it('counts students from every school, not just one', async () => {
    await enrol(fx.schoolA._id, 7, 'a');
    await enrol(fx.schoolB._id, 5, 'b');

    const res = await ops.get('/platform/analytics/tenants');

    expect(res.status).toBe(200);

    const names = res.body.data.busiest.map((t) => t.name);
    expect(names).toContain('Alpha Public School');
    expect(names).toContain('Beta International School');

    const total = res.body.data.busiest.reduce((sum, t) => sum + t.students, 0);
    expect(total).toBe(12);
  });

  /**
   * The failure this file exists for. An endpoint that quietly scoped itself
   * to one school would still answer 200 with a drawable chart — the numbers
   * would simply be too small, and nothing would say so.
   */
  it('adds up trips across schools rather than reporting one', async () => {
    const fleetA = await aFleet(fx.schoolA._id, 'A');
    const fleetB = await aFleet(fx.schoolB._id, 'B');

    // A bus runs one trip of each type per day: `{schoolId, busId,
    // serviceDate, tripType}` is unique, so the second is the afternoon run.
    await aTrip({ schoolId: fx.schoolA._id, ...fleetA }, 1);
    await aTrip({ schoolId: fx.schoolA._id, ...fleetA }, 1, { tripType: TRIP_TYPE.AFTERNOON });
    await aTrip({ schoolId: fx.schoolB._id, ...fleetB }, 1);

    const res = await ops.get(`/platform/analytics/operations?from=${daysAgo(3).toISOString()}`);

    expect(res.status).toBe(200);
    expect(res.body.data.totals.trips).toBe(3);
  });

  it('ranks the busiest school first', async () => {
    await enrol(fx.schoolA._id, 3, 'a');
    await enrol(fx.schoolB._id, 9, 'b');

    const res = await ops.get('/platform/analytics/tenants');

    expect(res.body.data.busiest[0].name).toBe('Beta International School');
    expect(res.body.data.busiest[0].students).toBe(9);
  });

  /**
   * The most useful figure on the screen: a tenant with children on the roll
   * and no buses running has usually stopped using the product, and nobody
   * finds that out from a billing report until the renewal.
   */
  it('names a school with children and no trips in the window', async () => {
    await enrol(fx.schoolA._id, 4, 'a');
    const fleetA = await aFleet(fx.schoolA._id, 'A');
    await aTrip({ schoolId: fx.schoolA._id, ...fleetA }, 1);

    await enrol(fx.schoolB._id, 6, 'b');

    const res = await ops.get(`/platform/analytics/tenants?from=${daysAgo(3).toISOString()}`);

    expect(res.body.data.quiet.map((s) => s.name)).toEqual(['Beta International School']);
  });
});

/* ========================================================================== */
/* Growth                                                                     */
/* ========================================================================== */

describe('growth', () => {
  /**
   * A cumulative line that starts at zero on the first day of the window
   * describes a company founded that morning. The schools that already
   * existed have to be counted once, before the series starts.
   */
  it('carries the schools that existed before the window into the running total', async () => {
    // Through the driver: mongoose's `timestamps` option owns `createdAt`
    // on a model update and would discard this.
    await models.School.collection.updateMany({}, { $set: { createdAt: daysAgo(400) } });

    const res = await ops.get(`/platform/analytics/growth?from=${daysAgo(7).toISOString()}`);

    expect(res.body.data.startedAt).toBe(2);
    expect(res.body.data.added).toBe(0);
    expect(res.body.data.series.at(-1).total).toBe(2);
  });

  it('counts a school created inside the window as added', async () => {
    // Through the driver: mongoose's `timestamps` option owns `createdAt`
    // on a model update and would discard this.
    await models.School.collection.updateMany({}, { $set: { createdAt: daysAgo(400) } });

    const res = await ops.get(`/platform/analytics/growth?from=${daysAgo(7).toISOString()}`);
    const before = res.body.data.series.at(-1).total;

    await models.School.create({
      name: 'New School',
      slug: 'new-school',
      status: 'ACTIVE',
      timezone: 'Asia/Kolkata',
    });

    const after = await ops.get(`/platform/analytics/growth?from=${daysAgo(7).toISOString()}`);

    expect(after.body.data.added).toBe(1);
    expect(after.body.data.series.at(-1).total).toBe(before + 1);
  });

  /**
   * A day with nothing in it must still be a row. A chart drawn from the
   * groups alone closes the gap, so a fortnight of holidays becomes a line
   * sloping smoothly through it — which is a lie about what happened.
   */
  it('gives every day in the window a row, including empty ones', async () => {
    const res = await ops.get(`/platform/analytics/growth?from=${daysAgo(6).toISOString()}`);

    expect(res.body.data.series).toHaveLength(7);
    expect(res.body.data.series.every((r) => typeof r.added === 'number')).toBe(true);
  });
});

/* ========================================================================== */
/* Revenue                                                                    */
/* ========================================================================== */

describe('revenue', () => {
  /**
   * A payment needs the invoice it settles. Built properly rather than
   * inserted raw, because `invoiceId` being required is the rule that stops
   * money appearing in this chart with nothing behind it.
   */
  const anInvoice = (schoolId, totalPaise) =>
    Invoice.create({
      schoolId,
      number: `INV-TEST-${Math.random().toString(36).slice(2, 8)}`,
      billTo: { name: 'A School' },
      subtotalPaise: totalPaise,
      totalPaise,
      status: 'ISSUED',
      issuedAt: daysAgo(5),
    });

  const aPayment = async (over = {}) => {
    const schoolId = over.schoolId ?? fx.schoolA._id;
    const amountPaise = over.amountPaise ?? 100_000;
    const invoice = await anInvoice(schoolId, amountPaise);

    return Payment.create({
      schoolId,
      invoiceId: invoice._id,
      number: `PAY-${Math.random().toString(36).slice(2, 8)}`,
      amountPaise,
      reference: `REF-${Math.random().toString(36).slice(2, 10)}`,
      method: PAYMENT_METHOD.BANK_TRANSFER,
      status: PAYMENT_STATUS.CONFIRMED,
      paidOn: daysAgo(2),
      declaredAt: daysAgo(2),
      confirmedAt: daysAgo(1),
      ...over,
    });
  };

  /**
   * `CLAUDE.md`: a tenant never confirms its own payment. A declared payment
   * is a school saying it has paid, and counting declarations as revenue
   * would let any school inflate this chart by filling in a form.
   */
  it('ignores a payment the school declared but nobody confirmed', async () => {
    await aPayment({ status: PAYMENT_STATUS.DECLARED, confirmedAt: null });

    const res = await ops.get(`/platform/analytics/revenue?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.confirmedPaise).toBe(0);
    expect(res.body.data.payments).toBe(0);
  });

  it('counts a confirmed payment', async () => {
    await aPayment();

    const res = await ops.get(`/platform/analytics/revenue?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.confirmedPaise).toBe(100_000);
    expect(res.body.data.payments).toBe(1);
  });

  /**
   * Banks take charges and people transpose digits. What arrived is the
   * confirmed figure, not the one the school typed, and summing the claim
   * would make this a record of what schools say they sent.
   */
  it('counts what actually arrived rather than what was claimed', async () => {
    await aPayment({ amountPaise: 100_000, confirmedAmountPaise: 97_500 });

    const res = await ops.get(`/platform/analytics/revenue?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.confirmedPaise).toBe(97_500);
  });

  /** Integer paise everywhere — a rupee figure never leaves `utils/money.js`. */
  it('reports money as whole paise', async () => {
    await aPayment({ amountPaise: 123_457 });

    const res = await ops.get(`/platform/analytics/revenue?from=${daysAgo(5).toISOString()}`);

    expect(Number.isInteger(res.body.data.confirmedPaise)).toBe(true);
    expect(res.body.data.confirmedPaise).toBe(123_457);
  });

  it('adds payments from different schools together', async () => {
    await aPayment({ schoolId: fx.schoolA._id, amountPaise: 60_000 });
    await aPayment({ schoolId: fx.schoolB._id, amountPaise: 40_000 });

    const res = await ops.get(`/platform/analytics/revenue?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.confirmedPaise).toBe(100_000);
  });
});

/* ========================================================================== */
/* Health                                                                     */
/* ========================================================================== */

describe('health', () => {
  /**
   * Errors are grouped by fingerprint, so one document is a *fault* and
   * `count` is how often it happened. Summing documents would report one bad
   * deploy that threw four hundred times as a single error.
   */
  it('sums the occurrence count, not the number of grouped rows', async () => {
    await ErrorLog.create({
      code: 'INTERNAL_ERROR',
      message: 'Something broke',
      severity: 'HIGH',
      status: 500,
      count: 400,
      occurredAt: daysAgo(1),
      firstSeenAt: daysAgo(1),
      lastSeenAt: daysAgo(1),
    });

    const res = await ops.get(`/platform/analytics/health?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.total).toBe(400);
    expect(res.body.data.serious).toBe(400);
  });

  it('separates serious faults from the rest', async () => {
    await ErrorLog.create({
      code: 'VALIDATION_ERROR',
      message: 'Bad field',
      severity: 'LOW',
      status: 422,
      count: 10,
      occurredAt: daysAgo(1),
      firstSeenAt: daysAgo(1),
      lastSeenAt: daysAgo(1),
    });

    const res = await ops.get(`/platform/analytics/health?from=${daysAgo(5).toISOString()}`);

    expect(res.body.data.total).toBe(10);
    expect(res.body.data.serious).toBe(0);
  });
});

/* ========================================================================== */
/* Who may ask                                                                */
/* ========================================================================== */

describe('who may ask', () => {
  const paths = [
    '/platform/analytics/growth',
    '/platform/analytics/operations',
    '/platform/analytics/revenue',
    '/platform/analytics/tenants',
    '/platform/analytics/health',
  ];

  /**
   * The same property that makes these endpoints useful makes them the worst
   * leak in the product: one request returning every school's roll size,
   * trip count and revenue.
   */
  it('refuses a school administrator every one of them', async () => {
    for (const path of paths) {
      expect((await adminA.get(path)).status, path).toBe(403);
    }
  });

  it('refuses a parent', async () => {
    for (const path of paths) {
      expect((await parentA.get(path)).status, path).toBe(403);
    }
  });

  it('refuses an unauthenticated caller', async () => {
    for (const path of paths) {
      expect((await authed('not-a-token').get(path)).status, path).toBe(401);
    }
  });

  /**
   * The guard is the permission, not the role. A platform account with
   * cross-tenant reach but without `platform.analytics.view` is still
   * refused — there is no `if (role === 'SYSTEM_ADMIN')` in this product.
   */
  it('refuses a platform account that lacks the analytics permission', async () => {
    const reader = await createTestUser({
      role: ROLES.SYSTEM_ADMIN,
      email: 'nocharts@platform.test',
    });

    await models.User.updateOne(
      { _id: reader._id },
      { $set: { deniedPermissions: ['platform.analytics.view'] } },
    );

    const client = authed((await login('nocharts@platform.test')).accessToken);

    for (const path of paths) {
      expect((await client.get(path)).status, path).toBe(403);
    }
  });

  it('allows the platform operator', async () => {
    for (const path of paths) {
      expect((await ops.get(path)).status, path).toBe(200);
    }
  });
});

/* ========================================================================== */

describe('the window', () => {
  it('refuses a range it cannot read', async () => {
    expect((await ops.get('/platform/analytics/growth?from=not-a-date')).status).toBe(422);
  });

  it('caps a range somebody asks for by hand', async () => {
    const res = await ops.get(`/platform/analytics/operations?from=${daysAgo(5000).toISOString()}`);

    expect(res.status).toBe(200);
    // Whatever the cap is, the series must be finite and aligned to it.
    expect(res.body.data.series.length).toBe(res.body.data.window.days);
    expect(res.body.data.series.length).toBeLessThan(1000);
  });

  it('defaults to a window rather than scanning everything', async () => {
    const res = await ops.get('/platform/analytics/operations');

    expect(res.status).toBe(200);
    expect(res.body.data.window.days).toBeGreaterThan(0);
    expect(res.body.data.series).toHaveLength(res.body.data.window.days);
  });
});
