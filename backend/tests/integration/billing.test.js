/**
 * Packages, subscriptions, entitlements and invoices (M11).
 *
 * Three claims carry this milestone, and they are what is tested:
 *
 *   **A catalogue edit does not restate a sale.** The subscription is a
 *   receipt, not a pointer at the shop window. If raising a price in October
 *   changes what a school agreed in March, every number in the system is
 *   negotiable after the fact.
 *
 *   **Entitlements bite.** `School.features` carried six flags since M2 that
 *   nothing read. A limit that does not refuse anything is a field.
 *
 *   **The paper trail is ordered and permanent.** Quotation, then a purchase
 *   order, then an invoice carrying it. An issued invoice is voided, never
 *   deleted.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Package } from '../../src/models/Package.js';
import { Subscription } from '../../src/models/Subscription.js';
import { Invoice } from '../../src/models/Invoice.js';
import { School } from '../../src/models/School.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { usageFor, assertSeatAvailable, hasFeature } from '../../src/services/entitlementService.js';
import { sweepExpiringSubscriptions, stageFor } from '../../src/jobs/subscriptionExpiry.js';
import { AUDIT_ACTION, ENTITLEMENT } from '../../src/constants/domain.js';

let fx;
let ops;
let admin;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  await Package.deleteMany({});
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
});

/** ₹1,200 a year, 10% off three years, forty students, no advanced reports. */
const aPackage = (over = {}) => ({
  name: 'Standard',
  code: `standard-${Math.random().toString(36).slice(2, 8)}`,
  pricePerYearPaise: 120_000,
  setupFeePaise: 0,
  terms: [
    { term: 'ONE_YEAR', discountPercent: 0 },
    { term: 'THREE_YEARS', discountPercent: 10 },
  ],
  limits: { maxStudents: 40, maxBuses: 2, maxStaff: null },
  features: { advancedReports: false, liveTracking: true },
  trialDays: 14,
  ...over,
});

const sell = async (body = {}) => {
  const pkg = (await ops.post('/platform/billing/packages').send(aPackage())).body.data;

  const res = await ops
    .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
    .send({ packageId: pkg.publicId, term: 'THREE_YEARS', ...body });

  return { pkg, subscription: res.body.data, res };
};

/* -------------------------------------------------------------------------- */

describe('the catalogue (`SA-18`)', () => {
  it('prices each term, with the discount falling out of the term', async () => {
    const pkg = (await ops.post('/platform/billing/packages').send(aPackage())).body.data;

    const res = await ops.get(`/platform/billing/packages/${pkg.publicId}/quote`);

    expect(res.status).toBe(200);

    const oneYear = res.body.data.options.find((o) => o.term === 'ONE_YEAR');
    const threeYears = res.body.data.options.find((o) => o.term === 'THREE_YEARS');

    expect(oneYear.netPaise).toBe(120_000);
    // 3 × 1,200 = 3,600, less 10%.
    expect(threeYears.grossPaise).toBe(360_000);
    expect(threeYears.netPaise).toBe(324_000);
  });

  it('refuses a school administrator the right to create one', async () => {
    expect((await admin.post('/platform/billing/packages').send(aPackage())).status).toBe(403);
  });

  it('audits a new package', async () => {
    const pkg = (await ops.post('/platform/billing/packages').send(aPackage())).body.data;

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.PACKAGE_CREATED,
      'target.publicId': pkg.publicId,
    }).lean();

    expect(audit).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */

describe('selling one (`SA-19`)', () => {
  it('copies the terms onto the subscription and dates the end of it', async () => {
    const { subscription, res } = await sell({ startsOn: '2026-04-01' });

    expect(res.status).toBe(201);
    expect(subscription.netPaise).toBe(324_000);
    expect(subscription.years).toBe(3);
    // A three-year term from 1 April ends the day before 1 April three years on.
    expect(subscription.endsOn).toContain('2029-03-31');
    expect(subscription.status).toBe('ACTIVE');
  });

  /*
   * The claim the whole design rests on. A subscription is a receipt.
   */
  it('is not restated when the catalogue price changes afterwards', async () => {
    const { pkg, subscription } = await sell();

    await ops
      .patch(`/platform/billing/packages/${pkg.publicId}`)
      .send({ pricePerYearPaise: 999_999 });

    const after = await Subscription.findOne({ publicId: subscription.publicId }).lean();

    expect(after.pricePerYearPaise).toBe(120_000);
    expect(after.netPaise).toBe(324_000);
  });

  it('does not widen what was sold when the catalogue limits change', async () => {
    const { pkg, subscription } = await sell();

    await ops
      .patch(`/platform/billing/packages/${pkg.publicId}`)
      .send({ limits: { maxStudents: 5000 } });

    const after = await Subscription.findOne({ publicId: subscription.publicId }).lean();
    expect(after.limits.maxStudents).toBe(40);
  });

  it('replaces whatever was live rather than running two', async () => {
    await sell();
    await sell();

    const live = await Subscription.countDocuments({
      schoolId: fx.schoolA._id,
      status: { $in: ['ACTIVE', 'TRIAL'] },
    });

    expect(live).toBe(1);
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(2);
  });

  it('turns the school’s dormant feature flags on from the package', async () => {
    await sell();

    const school = await School.findById(fx.schoolA._id).lean();
    expect(school.features.advancedReports).toBe(false);
    expect(school.features.liveTracking).toBe(true);
  });

  it('sells a trial with no money on it (`SA-09`)', async () => {
    const { subscription } = await sell({ trial: true });

    expect(subscription.status).toBe('TRIAL');
    expect(subscription.netPaise).toBe(0);

    // The thing that was missing: a trial with an end date.
    expect(subscription.endsOn).toBeTruthy();
    const days = Math.round(
      (new Date(subscription.endsOn) - new Date(subscription.startsOn)) / 86_400_000,
    );
    expect(days).toBe(14);
  });

  it('refuses a term the package is not sold on', async () => {
    const pkg = (await ops.post('/platform/billing/packages').send(aPackage())).body.data;

    const res = await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
      .send({ packageId: pkg.publicId, term: 'TWO_YEARS' });

    expect(res.status).toBe(422);
  });
});

/* -------------------------------------------------------------------------- */

describe('entitlements (`SA-10`)', () => {
  it('reports unlimited where nothing has been sold', async () => {
    const usage = await usageFor(fx.schoolA._id);

    expect(usage.source).toBe('school');
    expect(usage.students.limit).toBeNull();
    // Absence of a subscription is not a limit of zero.
    await expect(assertSeatAvailable(fx.schoolA._id, ENTITLEMENT.STUDENTS)).resolves.toBeUndefined();
  });

  it('counts seats against the package once one is sold', async () => {
    await sell();

    const usage = await usageFor(fx.schoolA._id);

    expect(usage.source).toBe('subscription');
    expect(usage.students.limit).toBe(40);
    expect(usage.buses.limit).toBe(2);
    expect(usage.staff.limit).toBeNull();
  });

  /* A limit that refuses nothing is a field, not a limit. */
  it('refuses the seat that would exceed the limit', async () => {
    const pkg = (await ops
      .post('/platform/billing/packages')
      .send(aPackage({ limits: { maxStudents: 1, maxBuses: null, maxStaff: null } }))).body.data;

    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    const klass = await SchoolClass.create({ schoolId: fx.schoolA._id, name: '5', level: 5 });

    const first = await admin.post('/students').send({
      admissionNumber: 'ADM-1',
      firstName: 'Aarav',
      lastName: 'Deshpande',
      classId: String(klass._id),
    });
    expect(first.status).toBe(201);

    const second = await admin.post('/students').send({
      admissionNumber: 'ADM-2',
      firstName: 'Riya',
      lastName: 'Sharma',
      classId: String(klass._id),
    });

    expect(second.status).toBe(409);
    expect(second.body.error.message).toMatch(/allows 1 students/i);
  });

  it('gives the seat back when a record is removed', async () => {
    const pkg = (await ops
      .post('/platform/billing/packages')
      .send(aPackage({ limits: { maxStudents: 1, maxBuses: null, maxStaff: null } }))).body.data;

    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    const klass = await SchoolClass.create({ schoolId: fx.schoolA._id, name: '5', level: 5 });
    const student = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-X',
      firstName: 'Aarav',
      classId: klass._id,
    });

    await expect(assertSeatAvailable(fx.schoolA._id, ENTITLEMENT.STUDENTS)).rejects.toThrow();

    // Counted live, not against a watermark.
    await Student.updateOne({ _id: student._id }, { $set: { isActive: false } });
    await expect(assertSeatAvailable(fx.schoolA._id, ENTITLEMENT.STUDENTS)).resolves.toBeUndefined();
  });

  it('reads a feature flag from the subscription, not the catalogue', async () => {
    const { pkg } = await sell();

    expect(await hasFeature(fx.schoolA._id, 'advancedReports')).toBe(false);

    await ops
      .patch(`/platform/billing/packages/${pkg.publicId}`)
      .send({ features: { advancedReports: true } });

    // Still false: they bought the package without it.
    expect(await hasFeature(fx.schoolA._id, 'advancedReports')).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */

describe('quotation, purchase order, invoice (`SA-20`, `SA-11`)', () => {
  it('carries the purchase-order number from the quotation onto the invoice', async () => {
    const { subscription } = await sell();

    const quotation = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/quotations`)
        .send({ subscriptionId: subscription.publicId, taxRatePercent: 18 })
    ).body.data;

    expect(quotation.number).toMatch(/^QTN-\d{4}-\d{4}$/);
    expect(quotation.totalPaise).toBe(324_000 + 58_320);

    await ops
      .post(`/platform/billing/quotations/${quotation.publicId}/accept`)
      .send({ purchaseOrderNumber: 'PO-2026-5512' });

    const invoice = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
        .send({ quotationId: quotation.publicId })
    ).body.data;

    // The reason the quotation comes first at all.
    expect(invoice.purchaseOrderNumber).toBe('PO-2026-5512');
    expect(invoice.totalPaise).toBe(quotation.totalPaise);
    expect(invoice.number).toMatch(/^INV-\d{4}-\d{4}$/);
  });

  it('will not invoice the same quotation twice', async () => {
    const { subscription } = await sell();
    const quotation = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/quotations`)
        .send({ subscriptionId: subscription.publicId })
    ).body.data;

    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
      .send({ quotationId: quotation.publicId });

    const second = await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
      .send({ quotationId: quotation.publicId });

    expect(second.status).toBe(409);
  });

  it('records a part payment without calling the invoice paid', async () => {
    const { subscription } = await sell();
    const invoice = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
        .send({ subscriptionId: subscription.publicId })
    ).body.data;

    const part = await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/pay`)
      .send({ amountPaise: 100_000, method: 'BANK_TRANSFER' });

    expect(part.body.data.status).toBe('ISSUED');
    expect(part.body.data.amountPaidPaise).toBe(100_000);

    const rest = await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/pay`)
      .send({ amountPaise: invoice.totalPaise - 100_000 });

    expect(rest.body.data.status).toBe('PAID');
  });

  it('voids rather than deletes, and refuses to void a paid one', async () => {
    const { subscription } = await sell();
    const invoice = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
        .send({ subscriptionId: subscription.publicId })
    ).body.data;

    const voided = await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/void`)
      .send({ reason: 'Raised against the wrong term.' });

    expect(voided.status).toBe(200);
    expect(voided.body.data.status).toBe('VOID');
    // Still there: "we never sent that" and "we withdrew it" are different facts.
    expect(await Invoice.countDocuments({ publicId: invoice.publicId })).toBe(1);

    await expect(
      Invoice.deleteMany({ schoolId: fx.schoolA._id }),
    ).rejects.toThrow(/voided, not deleted/i);
  });

  it('refuses to void an invoice that has been paid', async () => {
    const { subscription } = await sell();
    const invoice = (
      await ops
        .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
        .send({ subscriptionId: subscription.publicId })
    ).body.data;

    await ops.post(`/platform/billing/invoices/${invoice.publicId}/pay`).send({});

    const res = await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/void`)
      .send({ reason: 'Changed our mind.' });

    expect(res.status).toBe(409);
  });
});

/* -------------------------------------------------------------------------- */

describe('a school’s own view (`SC-19`)', () => {
  it('shows the plan, the usage and the invoices', async () => {
    const { subscription } = await sell();
    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
      .send({ subscriptionId: subscription.publicId });

    const res = await admin.get('/billing');

    expect(res.status).toBe(200);
    expect(res.body.data.current.packageName).toBe('Standard');
    expect(res.body.data.usage.students.limit).toBe(40);
    expect(res.body.data.invoices).toHaveLength(1);
  });

  it('is read-only: a school cannot sell itself a package', async () => {
    const pkg = (await ops.post('/platform/billing/packages').send(aPackage())).body.data;

    const res = await admin
      .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    expect(res.status).toBe(403);
  });

  it('never shows another school’s invoices', async () => {
    const { subscription } = await sell();
    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/invoices`)
      .send({ subscriptionId: subscription.publicId });

    const outsider = authed((await login('admin@beta.test')).accessToken);
    const res = await outsider.get('/billing');

    expect(res.status).toBe(200);
    expect(res.body.data.invoices).toHaveLength(0);
    expect(res.body.data.current).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */

describe('expiry (`SA-09`)', () => {
  const at = (days) => new Date(Date.now() + days * 86_400_000);

  it('places a subscription in the right stage', () => {
    expect(stageFor(at(-1))?.key).toBe('LAPSED');
    expect(stageFor(at(3))?.key).toBe('WEEK');
    expect(stageFor(at(20))?.key).toBe('MONTH');
    expect(stageFor(at(90))).toBeNull();
  });

  it('warns once per stage, not once per sweep', async () => {
    const { subscription } = await sell();
    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(20) } },
    );

    expect((await sweepExpiringSubscriptions()).notified).toBe(1);
    expect((await sweepExpiringSubscriptions()).notified).toBe(0);
  });

  /* The thing that did not exist: a trial that ends. */
  it('expires a lapsed subscription once its grace has run out', async () => {
    const { subscription } = await sell({ trial: true });

    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(-30), graceDays: 14 } },
    );

    const result = await sweepExpiringSubscriptions();

    expect(result.expired).toBe(1);
    const after = await Subscription.findOne({ publicId: subscription.publicId }).lean();
    expect(after.status).toBe('EXPIRED');
  });

  it('leaves a lapsed one alone while it is still in grace', async () => {
    const { subscription } = await sell();
    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(-2), graceDays: 14 } },
    );

    expect((await sweepExpiringSubscriptions()).expired).toBe(0);
  });

  /*
   * A lapse is not a suspension, and the sweep no longer conflates them
   * (`SA-26`).
   *
   * It used to set `School.status = SUSPENDED`, and `authService` refuses a
   * sign-in to any school that is not operational — so the single account
   * able to renew, the school administrator, was locked out by the lapse
   * itself. A lapse now restricts writes through `accessService` and leaves
   * the tenant alone; suspending a school stays a deliberate act by a
   * platform operator, with a reason on it.
   */
  it('expires the subscription without suspending the school', async () => {
    const { subscription } = await sell({ expiryAction: 'SUSPEND' });
    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(-30), graceDays: 0 } },
    );

    const result = await sweepExpiringSubscriptions();

    expect(result.expired).toBe(1);
    expect(result.restricted).toBe(1);

    const school = await School.findById(fx.schoolA._id).lean();
    expect(school.status).not.toBe('SUSPENDED');
  });

  it('still lets the administrator sign in after a lapse, so they can renew', async () => {
    const { subscription } = await sell({ expiryAction: 'SUSPEND' });
    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(-30), graceDays: 0 } },
    );

    await sweepExpiringSubscriptions();

    const again = await login('admin@alpha.test');
    expect(again.res.status).toBe(200);
    expect(again.accessToken).toBeTruthy();
  });

  it('grants no grace at all when the package says SUSPEND', async () => {
    const { subscription } = await sell({ expiryAction: 'SUSPEND' });
    // Fourteen days of grace on the row, and the action says ignore it.
    await Subscription.updateOne(
      { publicId: subscription.publicId },
      { $set: { endsOn: at(-2), graceDays: 14 } },
    );

    expect((await sweepExpiringSubscriptions()).expired).toBe(1);
  });
});

/* -------------------------------------------------------------------------- */

describe('platform settings (`SA-15`)', () => {
  it('creates itself on first read', async () => {
    const res = await ops.get('/platform/billing/settings');

    expect(res.status).toBe(200);
    expect(res.body.data.billing.defaultTaxRatePercent).toBe(18);
  });

  it('merges a partial update rather than replacing the object', async () => {
    await ops.patch('/platform/billing/settings').send({ billing: { taxId: '27AAAAA0000A1Z5' } });

    const res = await ops.get('/platform/billing/settings');

    expect(res.body.data.billing.taxId).toBe('27AAAAA0000A1Z5');
    // The other five must survive.
    expect(res.body.data.billing.defaultTaxRatePercent).toBe(18);
    expect(res.body.data.billing.paymentTermsDays).toBe(30);
  });

  it('refuses a school administrator', async () => {
    expect((await admin.get('/platform/billing/settings')).status).toBe(403);
  });
});
