/**
 * The sale, end to end (`SA-24`–`SA-26`, M22).
 *
 * A school asks for a package, we quote it, they accept with a purchase
 * order, we invoice, they tell us they paid, we confirm the money, and the
 * term starts. Seven steps across two planes, and the assertions here are
 * mostly about **which plane each step belongs to** — because the thing that
 * makes this flow safe is not any one check, it is that the three steps a
 * tenant can take all change nothing.
 *
 * The attack-shaped half of this lives in `saleSecurity.test.js`. This file
 * is the product working.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Package } from '../../src/models/Package.js';
import { Subscription } from '../../src/models/Subscription.js';
import { SubscriptionRequest } from '../../src/models/SubscriptionRequest.js';
import { Payment } from '../../src/models/Payment.js';
import { Invoice, Quotation } from '../../src/models/Invoice.js';
import { School } from '../../src/models/School.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { evaluateAccess, forgetAccess } from '../../src/services/accessService.js';
import { sweepExpiringSubscriptions } from '../../src/jobs/subscriptionExpiry.js';
import { AUDIT_ACTION } from '../../src/constants/domain.js';

let fx;
let ops;
let admin;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  await Package.deleteMany({});
  forgetAccess();
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
});

/* Fixtures ----------------------------------------------------------------- */

const uniqueCode = (stem) => `${stem}-${Math.random().toString(36).slice(2, 8)}`;

/** ₹1,200 a year, 10% off three years. */
const aPackage = (over = {}) => ({
  name: 'Standard',
  code: uniqueCode('standard'),
  pricePerYearPaise: 120_000,
  terms: [
    { term: 'ONE_YEAR', discountPercent: 0 },
    { term: 'THREE_YEARS', discountPercent: 10 },
  ],
  limits: { maxStudents: 400, maxBuses: 10, maxStaff: null },
  features: { advancedReports: true },
  ...over,
});

/** A week, free, once per school. The shape the product actually sells. */
const aTrialPackage = (over = {}) => ({
  name: 'Free trial',
  code: uniqueCode('trial'),
  pricePerYearPaise: 0,
  terms: [{ term: 'ONE_YEAR', discountPercent: 0 }],
  isTrial: true,
  trialDays: 7,
  limits: { maxStudents: 50, maxBuses: 2, maxStaff: 10 },
  ...over,
});

const createPackage = async (body) =>
  (await ops.post('/platform/billing/packages').send(body)).body.data;

/** Everything up to "the school is waiting to be invoiced". */
async function throughAcceptance({ term = 'ONE_YEAR', pkg } = {}) {
  const created = pkg ?? (await createPackage(aPackage()));

  const request = (
    await admin.post('/billing/requests').send({ packageId: created.publicId, term })
  ).body.data;

  const quoted = (
    await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({
      taxRatePercent: 18,
    })
  ).body.data;

  await admin
    .post(`/billing/quotations/${quoted.quotation.publicId}/accept`)
    .send({ purchaseOrderNumber: 'PO-2026-5512' });

  return { pkg: created, request, quotation: quoted.quotation };
}

/** …and the invoice on the end of it. */
async function throughInvoice(options) {
  const state = await throughAcceptance(options);

  const invoiced = (
    await ops.post(`/platform/billing/requests/${state.request.publicId}/invoice`).send({})
  ).body.data;

  return { ...state, invoice: invoiced.invoice };
}

/* ========================================================================== */

describe('the catalogue a school sees (`SA-24`)', () => {
  it('shows active public packages, priced on every term by the server', async () => {
    await createPackage(aPackage());

    const res = await admin.get('/billing/packages');

    expect(res.status).toBe(200);

    const [pkg] = res.body.data.packages;
    const threeYears = pkg.options.find((o) => o.term === 'THREE_YEARS');

    // 3 × ₹1,200 = ₹3,600, less 10%. The figure the sale will use.
    expect(threeYears.grossPaise).toBe(360_000);
    expect(threeYears.netPaise).toBe(324_000);
  });

  it('hides a withdrawn package', async () => {
    const pkg = await createPackage(aPackage());
    await ops.patch(`/platform/billing/packages/${pkg.publicId}`).send({ isActive: false });

    const res = await admin.get('/billing/packages');
    expect(res.body.data.packages).toHaveLength(0);
  });

  it('hides a package kept off the public list', async () => {
    await createPackage(aPackage({ isPublic: false }));

    const res = await admin.get('/billing/packages');
    expect(res.body.data.packages).toHaveLength(0);
  });

  it('says whether this school may still take a trial', async () => {
    await createPackage(aTrialPackage());

    expect((await admin.get('/billing/packages')).body.data.trialAvailable).toBe(true);
  });
});

/* ========================================================================== */

describe('the trial (`SA-24`)', () => {
  it('starts itself, for a week, with no money and no invoice', async () => {
    const pkg = await createPackage(aTrialPackage());

    const res = await admin.post('/billing/requests').send({ packageId: pkg.publicId });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('ACTIVATED');

    const subscription = await Subscription.findOne({ schoolId: fx.schoolA._id }).lean();

    expect(subscription.isTrial).toBe(true);
    expect(subscription.status).toBe('TRIAL');
    expect(subscription.netPaise).toBe(0);

    const days = Math.round(
      (subscription.endsOn.getTime() - subscription.startsOn.getTime()) / 86_400_000,
    );
    expect(days).toBe(7);

    expect(await Invoice.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('gives the school the trial package’s limits', async () => {
    const pkg = await createPackage(aTrialPackage());
    await admin.post('/billing/requests').send({ packageId: pkg.publicId });

    const usage = (await admin.get('/billing/usage')).body.data;
    expect(usage.students.limit).toBe(50);
    expect(usage.buses.limit).toBe(2);
  });

  it('refuses a second trial, ever — even after the first has expired', async () => {
    const pkg = await createPackage(aTrialPackage());
    await admin.post('/billing/requests').send({ packageId: pkg.publicId });

    // Run it out and sweep it, so nothing is live any more.
    await Subscription.updateOne(
      { schoolId: fx.schoolA._id },
      { $set: { endsOn: new Date(Date.now() - 86_400_000) } },
    );
    await sweepExpiringSubscriptions();
    forgetAccess();

    const second = await admin.post('/billing/requests').send({ packageId: pkg.publicId });

    expect(second.status).toBe(409);
    expect(second.body.error.details.reason).toBe('TRIAL_ALREADY_USED');
    expect((await admin.get('/billing/packages')).body.data.trialAvailable).toBe(false);
  });

  it('refuses a trial to a school that is already on a package', async () => {
    const trial = await createPackage(aTrialPackage());
    await throughPayment();

    expect((await admin.post('/billing/requests').send({ packageId: trial.publicId })).status).toBe(
      409,
    );
  });
});

/* ========================================================================== */

describe('request → quote → accept → invoice', () => {
  it('records the request with a quotable number and nothing else', async () => {
    const pkg = await createPackage(aPackage());

    const res = await admin
      .post('/billing/requests')
      .send({ packageId: pkg.publicId, term: 'THREE_YEARS', notes: 'Three years please.' });

    expect(res.status).toBe(201);
    expect(res.body.data.number).toMatch(/^REQ-\d{4}-\d{4}$/);
    expect(res.body.data.status).toBe('SUBMITTED');
    expect(res.body.data.quoted).toBeNull();

    // The question changed nothing about what the school may use.
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('derives the kind rather than believing the school', async () => {
    const pkg = await createPackage(aPackage());

    const first = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;
    expect(first.kind).toBe('NEW');

    await admin.post(`/billing/requests/${first.publicId}/withdraw`).send({});
    await throughPayment({ pkg });

    const renewal = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    expect(renewal.kind).toBe('RENEWAL');
  });

  it('freezes the price onto the request when we quote it', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'THREE_YEARS' })
    ).body.data;

    const res = await ops
      .post(`/platform/billing/requests/${request.publicId}/quote`)
      .send({ taxRatePercent: 18 });

    expect(res.status).toBe(201);
    expect(res.body.data.request.quoted.netPaise).toBe(324_000);

    // ₹3,240 plus 18%.
    expect(res.body.data.quotation.totalPaise).toBe(324_000 + 58_320);
  });

  it('does not restate a frozen quotation when the catalogue moves', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({});

    // Double the price after quoting.
    await ops
      .patch(`/platform/billing/packages/${pkg.publicId}`)
      .send({ pricePerYearPaise: 240_000 });

    const after = await SubscriptionRequest.findOne({ publicId: request.publicId }).lean();
    expect(after.quoted.pricePerYearPaise).toBe(120_000);
  });

  it('carries the purchase-order number from acceptance onto the invoice', async () => {
    const { invoice } = await throughInvoice();

    expect(invoice.purchaseOrderNumber).toBe('PO-2026-5512');
    expect(invoice.number).toMatch(/^INV-\d{4}-\d{4}$/);
    expect(invoice.status).toBe('ISSUED');
  });

  it('refuses to invoice a quotation the school has not accepted', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({});

    const res = await ops
      .post(`/platform/billing/requests/${request.publicId}/invoice`)
      .send({});

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/not accepted/i);
  });

  it('refuses to accept a quotation that has expired', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    // An offer that has lapsed is not an offer. Nothing was checking
    // `validUntil`, so a school could sit on a quotation for a year and then
    // accept last year's price.
    await Quotation.updateOne(
      { publicId: quoted.quotation.publicId },
      { $set: { validUntil: new Date(Date.now() - 86_400_000) } },
    );

    const res = await admin
      .post(`/billing/quotations/${quoted.quotation.publicId}/accept`)
      .send({ purchaseOrderNumber: 'PO-1' });

    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('QUOTATION_EXPIRED');
  });

  it('allows only one open request at a time', async () => {
    const pkg = await createPackage(aPackage());

    expect(
      (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' }))
        .status,
    ).toBe(201);

    const second = await admin
      .post('/billing/requests')
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    expect(second.status).toBe(409);
    expect(second.body.error.details.reason).toBe('REQUEST_ALREADY_OPEN');
  });

  it('lets a school withdraw a request it has been quoted for', async () => {
    /*
     * One open request per school is an invariant, so withdrawal has to run
     * as far as acceptance. It used to stop at SUBMITTED, which left a school
     * that asked for the wrong package and was quoted for it unable to
     * withdraw it *or* raise another.
     */
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({});

    const res = await admin.post(`/billing/requests/${request.publicId}/withdraw`).send({});

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('WITHDRAWN');

    // And the school is free to ask for something else.
    expect(
      (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' }))
        .status,
    ).toBe(201);
  });

  it('refuses to withdraw one the school has already accepted', async () => {
    const { request } = await throughAcceptance();

    const res = await admin.post(`/billing/requests/${request.publicId}/withdraw`).send({});

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/accepted and invoiced/i);
  });

  it('takes the offer off the table when the request is rejected', async () => {
    /*
     * A quotation used to outlive its request: the school was still told it
     * had one waiting, still shown the form, and could still accept an offer
     * that could never become an invoice.
     */
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    await ops
      .post(`/platform/billing/requests/${request.publicId}/reject`)
      .send({ reason: 'Not available on that term.' });

    const after = await Quotation.findOne({ publicId: quoted.quotation.publicId }).lean();
    expect(after.status).toBe('DECLINED');

    const res = await admin
      .post(`/billing/quotations/${quoted.quotation.publicId}/accept`)
      .send({ purchaseOrderNumber: 'PO-STALE' });

    expect(res.status).toBe(409);
  });

  it('takes the offer off the table when the school withdraws', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    await admin.post(`/billing/requests/${request.publicId}/withdraw`).send({});

    const after = await Quotation.findOne({ publicId: quoted.quotation.publicId }).lean();
    expect(after.status).toBe('DECLINED');
  });

  it('lets a withdrawn request be replaced', async () => {
    const pkg = await createPackage(aPackage());
    const first = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    await admin.post(`/billing/requests/${first.publicId}/withdraw`).send({});

    expect(
      (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' }))
        .status,
    ).toBe(201);
  });
});

/* ========================================================================== */

/** The whole thing, through to a running term. */
async function throughPayment(options) {
  const state = await throughInvoice(options);

  const payment = (
    await admin.post(`/billing/invoices/${state.invoice.publicId}/payments`).send({
      amountPaise: state.invoice.totalPaise,
      method: 'BANK_TRANSFER',
      reference: `UTR${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
      paidOn: new Date().toISOString(),
    })
  ).body.data;

  const confirmed = (
    await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})
  ).body.data;

  forgetAccess();
  return { ...state, payment, confirmed };
}

describe('declaring and confirming a payment (`SA-25`)', () => {
  it('declares without settling anything', async () => {
    const { invoice } = await throughInvoice();

    const res = await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send({
      amountPaise: invoice.totalPaise,
      method: 'BANK_TRANSFER',
      reference: 'UTR9988776655',
      paidOn: new Date().toISOString(),
    });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('DECLARED');

    const after = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    expect(after.status).toBe('ISSUED');
    expect(after.amountPaidPaise).toBe(0);

    // And still nothing running.
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('settles the invoice and starts the term when the platform confirms', async () => {
    const { invoice, confirmed } = await throughPayment();

    expect(confirmed.invoice.status).toBe('PAID');
    expect(confirmed.subscription).toBeTruthy();
    expect(confirmed.subscription.status).toBe('ACTIVE');

    const settled = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    expect(settled.amountPaidPaise).toBe(settled.totalPaise);
  });

  it('ends the term a year after the money, not after the request', async () => {
    const { confirmed } = await throughPayment({ term: 'ONE_YEAR' });

    const starts = new Date(confirmed.subscription.startsOn);
    const ends = new Date(confirmed.subscription.endsOn);

    expect(starts.toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    expect(ends.getUTCFullYear()).toBe(starts.getUTCFullYear() + 1);
  });

  it('marks the request activated and links everything together', async () => {
    const { request } = await throughPayment();

    const after = await SubscriptionRequest.findOne({ publicId: request.publicId }).lean();

    expect(after.status).toBe('ACTIVATED');
    expect(after.quotationId).toBeTruthy();
    expect(after.invoiceId).toBeTruthy();
    expect(after.subscriptionId).toBeTruthy();
    expect(after.activatedAt).toBeTruthy();
  });

  it('takes a part payment without settling or activating', async () => {
    const { invoice } = await throughInvoice();

    const payment = (
      await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send({
        amountPaise: 1_000,
        method: 'CHEQUE',
        reference: 'CHQ-000123',
        paidOn: new Date().toISOString(),
      })
    ).body.data;

    const res = await ops
      .post(`/platform/billing/payments/${payment.publicId}/confirm`)
      .send({});

    expect(res.body.data.invoice.status).toBe('ISSUED');
    expect(res.body.data.invoice.amountPaidPaise).toBe(1_000);
    expect(res.body.data.subscription).toBeNull();
  });

  it('rejects a payment it cannot find, and says so', async () => {
    const { invoice } = await throughInvoice();

    const payment = (
      await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send({
        amountPaise: invoice.totalPaise,
        method: 'BANK_TRANSFER',
        reference: 'UTR-WRONG',
        paidOn: new Date().toISOString(),
      })
    ).body.data;

    const res = await ops
      .post(`/platform/billing/payments/${payment.publicId}/reject`)
      .send({ reason: 'No transfer with that reference reached the account.' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('REJECTED');

    const after = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    expect(after.amountPaidPaise).toBe(0);
  });

  it('never deletes a payment', async () => {
    await throughPayment();

    await expect(Payment.deleteMany({ schoolId: fx.schoolA._id })).rejects.toThrow(
      /rejected, not deleted/i,
    );
  });

  it('audits the confirmation, with the invoice it settled', async () => {
    const { payment } = await throughPayment();

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.PAYMENT_CONFIRMED,
      'target.publicId': payment.publicId,
    }).lean();

    expect(audit).toBeTruthy();
    expect(audit.context.invoice).toMatch(/^INV-/);
  });
});

/* ========================================================================== */

describe('renewal', () => {
  it('chains the new term onto the end of the old one', async () => {
    const pkg = await createPackage(aPackage());
    const first = await throughPayment({ pkg, term: 'ONE_YEAR' });

    const firstEnds = new Date(first.confirmed.subscription.endsOn);

    const second = await throughPayment({ pkg, term: 'ONE_YEAR' });
    const starts = new Date(second.confirmed.subscription.startsOn);

    // The day after the old term ended, not today: paying early must not
    // cost a school the rest of its current year.
    expect(starts.toISOString().slice(0, 10)).toBe(
      new Date(firstEnds.getTime() + 86_400_000).toISOString().slice(0, 10),
    );
    expect(second.confirmed.subscription.previousSubscriptionId).toBeTruthy();
  });

  it('leaves exactly one live subscription behind', async () => {
    const pkg = await createPackage(aPackage());
    await throughPayment({ pkg });
    await throughPayment({ pkg });

    const live = await Subscription.countDocuments({
      schoolId: fx.schoolA._id,
      status: { $in: ['TRIAL', 'ACTIVE'] },
    });

    expect(live).toBe(1);
    // And the history is kept, not overwritten.
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(2);
  });

  it('does not chain a paid term onto a trial — the paid year starts now', async () => {
    const trial = await createPackage(aTrialPackage());
    await admin.post('/billing/requests').send({ packageId: trial.publicId });

    const { confirmed } = await throughPayment();

    expect(new Date(confirmed.subscription.startsOn).toISOString().slice(0, 10)).toBe(
      new Date().toISOString().slice(0, 10),
    );
  });
});

/* ========================================================================== */

describe('what a school may do while it owes us money (`SA-26`)', () => {
  const aBus = () => {
    const n = Math.floor(Math.random() * 9000) + 1000;
    return {
      fleetNumber: `BUS-${n}`,
      ownershipType: 'SCHOOL',
      registrationNumber: `MH-24-AB-${n}`,
      chassisNumber: `MA1TA200000${n}`,
      capacity: 40,
    };
  };

  it('leaves a school with no subscription alone', async () => {
    const decision = await evaluateAccess(fx.schoolA._id);

    expect(decision.state).toBe('OPEN');
    expect(decision.reason).toBe('NEVER_SOLD');
    expect((await admin.post('/buses').send(aBus())).status).toBe(201);
  });

  it('opens up once a term is running', async () => {
    await throughPayment();

    expect((await evaluateAccess(fx.schoolA._id)).state).toBe('OPEN');
    expect((await admin.post('/buses').send(aBus())).status).toBe(201);
  });

  it('restricts writes once the term has lapsed', async () => {
    await throughPayment();

    await Subscription.updateOne(
      { schoolId: fx.schoolA._id, status: 'ACTIVE' },
      { $set: { endsOn: new Date(Date.now() - 60 * 86_400_000), graceDays: 0 } },
    );
    await sweepExpiringSubscriptions();
    forgetAccess();

    expect((await evaluateAccess(fx.schoolA._id)).reason).toBe('LAPSED');

    const res = await admin.post('/buses').send(aBus());

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
  });

  it('keeps every read working while restricted', async () => {
    await throughPayment();
    await lapse();

    expect((await admin.get('/buses')).status).toBe(200);
    expect((await admin.get('/students')).status).toBe(200);
    expect((await admin.get('/school')).status).toBe(200);
  });

  it('never blocks an emergency', async () => {
    await throughPayment();
    await lapse();

    const res = await admin
      .post('/emergencies')
      .send({ type: 'MEDICAL', description: 'A child is unwell on the bus.' });

    // Whatever it answers, it is not the subscription that refused it.
    expect(res.status).not.toBe(402);
  });

  it('never blocks the offline attendance outbox draining', async () => {
    await throughPayment();
    await lapse();

    const res = await admin.post('/trips/attendance/sync').send({ events: [] });

    expect(res.status).not.toBe(402);
  });

  it('leaves the way out open — billing still takes writes', async () => {
    const pkg = await createPackage(aPackage());
    await throughPayment({ pkg });
    await lapse();

    const res = await admin
      .post('/billing/requests')
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    expect(res.status).toBe(201);
  });

  it('lifts the restriction the moment the renewal is confirmed', async () => {
    const pkg = await createPackage(aPackage());
    await throughPayment({ pkg });
    await lapse();

    expect((await admin.post('/buses').send(aBus())).status).toBe(402);

    await throughPayment({ pkg });

    expect((await admin.post('/buses').send(aBus())).status).toBe(201);
  });

  it('never restricts a system admin acting inside the school', async () => {
    await throughPayment();
    await lapse();

    const res = await ops
      .post('/buses')
      .set('x-school-id', String(fx.schoolA._id))
      .send(aBus());

    expect(res.status).toBe(201);
  });

  it('reports the decision on its own endpoint, for the banner', async () => {
    await throughPayment();
    await lapse();

    const res = await admin.get('/billing/access');

    expect(res.status).toBe(200);
    expect(res.body.data.state).toBe('RESTRICTED');
    expect(res.body.data.reason).toBe('LAPSED');
  });

  /** Run the live term out and sweep it. */
  async function lapse() {
    await Subscription.updateOne(
      { schoolId: fx.schoolA._id, status: { $in: ['ACTIVE', 'TRIAL'] } },
      { $set: { endsOn: new Date(Date.now() - 60 * 86_400_000), graceDays: 0 } },
    );
    await sweepExpiringSubscriptions();
    forgetAccess();
  }
});

/* ========================================================================== */

describe('a school created straight onto a package', () => {
  it('is active and limited from its first request', async () => {
    const pkg = await createPackage(aPackage({ limits: { maxStudents: 5 } }));

    const res = await ops.post('/platform/schools').send({
      name: 'Gamma Montessori',
      slug: `gamma-${Math.random().toString(36).slice(2, 8)}`,
      admin: {
        email: `head.${Math.random().toString(36).slice(2, 8)}@gamma.test`,
        firstName: 'Gita',
        lastName: 'Rao',
      },
      package: { packageId: pkg.publicId, term: 'ONE_YEAR' },
    });

    expect(res.status).toBe(201);

    const school = await School.findOne({ name: 'Gamma Montessori' }).lean();
    const subscription = await Subscription.findOne({ schoolId: school._id }).lean();

    expect(subscription).toBeTruthy();
    expect(subscription.limits.maxStudents).toBe(5);
    expect(subscription.status).toBe('ACTIVE');
  });

  it('starts on a trial when asked for one', async () => {
    const pkg = await createPackage(aTrialPackage());

    const res = await ops.post('/platform/schools').send({
      name: 'Delta School',
      slug: `delta-${Math.random().toString(36).slice(2, 8)}`,
      admin: {
        email: `head.${Math.random().toString(36).slice(2, 8)}@delta.test`,
        firstName: 'Dev',
        lastName: 'Shah',
      },
      package: { packageId: pkg.publicId, term: 'ONE_YEAR', trial: true },
    });

    expect(res.status).toBe(201);

    const school = await School.findOne({ name: 'Delta School' }).lean();
    const subscription = await Subscription.findOne({ schoolId: school._id }).lean();

    expect(subscription.isTrial).toBe(true);
    expect(subscription.status).toBe('TRIAL');
  });
});
