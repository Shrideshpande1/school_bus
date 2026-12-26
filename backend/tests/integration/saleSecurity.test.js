/**
 * The billing subsystem, attacked (M22).
 *
 * Every test in this file is written from the outside: assume a school
 * administrator who has read the JavaScript bundle, knows every endpoint and
 * every field name, has their own valid token, and wants a year of service
 * without paying for it — or wants to read a rival school's invoices.
 *
 * The flow has exactly three steps a tenant can take, and each is here to
 * answer one question:
 *
 *   **Can a tenant promote itself?** Raise its own quotation, invoice
 *   itself, confirm its own payment, edit the catalogue, or reach any
 *   `/platform` route at all.
 *
 *   **Can a tenant pay less than it owes?** Tamper with a price, a total, a
 *   discount, a term, a currency or an amount anywhere between the shop
 *   window and the invoice.
 *
 *   **Can a tenant see another tenant?** Reach a quotation, an invoice, a
 *   payment or a request belonging to a different school, by id, by header,
 *   by query parameter or by body field.
 *
 * Plus the ones that are not about a tenant at all: replay, double-spend,
 * injection, mass assignment, and whether the audit trail actually records
 * who did what.
 *
 * Where a test asserts a **404 rather than a 403**, that is deliberate and
 * is the point of the test: telling an attacker "forbidden" confirms the id
 * exists, which is a disclosure. Narrowing the query by tenant makes the two
 * cases indistinguishable.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed, api, base } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createTestUser,
  waitForLogs,
} from '../helpers/fixtures.js';
import { Package } from '../../src/models/Package.js';
import { Subscription } from '../../src/models/Subscription.js';
import { SubscriptionRequest } from '../../src/models/SubscriptionRequest.js';
import { Payment } from '../../src/models/Payment.js';
import { Invoice, Quotation } from '../../src/models/Invoice.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { SecurityLog } from '../../src/models/SecurityLog.js';
import { forgetAccess } from '../../src/services/accessService.js';
import { ROLES } from '../../src/constants/roles.js';
import { AUDIT_ACTION, SECURITY_EVENT } from '../../src/constants/domain.js';

let fx;
let ops; //     the platform
let admin; //   school A's administrator — the attacker in most of these
let adminB; //  school B's administrator
let teacher; // a narrower account inside school A
let parent; //  the narrowest account there is

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  await Package.deleteMany({});
  forgetAccess();
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
  adminB = authed((await login('admin@beta.test')).accessToken);
  teacher = authed((await login('teacher@alpha.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
});

/* Fixtures ----------------------------------------------------------------- */

const uniqueCode = (stem) => `${stem}-${Math.random().toString(36).slice(2, 8)}`;

const aPackage = (over = {}) => ({
  name: 'Standard',
  code: uniqueCode('standard'),
  pricePerYearPaise: 120_000,
  terms: [{ term: 'ONE_YEAR', discountPercent: 0 }],
  limits: { maxStudents: 400 },
  ...over,
});

const createPackage = async (body) =>
  (await ops.post('/platform/billing/packages').send(body)).body.data;

/** A request, quoted, accepted and invoiced — for school A unless told otherwise. */
async function anInvoice({ as = admin, schoolId = fx.schoolA._id, pkg } = {}) {
  const created = pkg ?? (await createPackage(aPackage()));

  const request = (await as.post('/billing/requests').send({ packageId: created.publicId, term: 'ONE_YEAR' })).body
    .data;

  const quoted = (
    await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
  ).body.data;

  await as
    .post(`/billing/quotations/${quoted.quotation.publicId}/accept`)
    .send({ purchaseOrderNumber: 'PO-1' });

  const invoiced = (
    await ops.post(`/platform/billing/requests/${request.publicId}/invoice`).send({})
  ).body.data;

  return {
    pkg: created,
    schoolId,
    request,
    quotation: quoted.quotation,
    invoice: invoiced.invoice,
  };
}

const aDeclaration = (over = {}) => ({
  amountPaise: 1_000,
  method: 'BANK_TRANSFER',
  reference: `UTR${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
  paidOn: new Date().toISOString(),
  ...over,
});

/* ========================================================================== */
/* 1 — can a tenant promote itself?                                           */
/* ========================================================================== */

describe('a tenant cannot reach the platform plane', () => {
  const PLATFORM_WRITES = [
    ['post', '/platform/billing/packages'],
    ['post', '/platform/billing/requests/REQ-AAAAAA/quote'],
    ['post', '/platform/billing/requests/REQ-AAAAAA/reject'],
    ['post', '/platform/billing/requests/REQ-AAAAAA/invoice'],
    ['post', '/platform/billing/payments/PAY-AAAAAA/confirm'],
    ['post', '/platform/billing/payments/PAY-AAAAAA/reject'],
    ['post', '/platform/billing/invoices/INV-AAAAAA/pay'],
    ['post', '/platform/billing/invoices/INV-AAAAAA/void'],
    ['patch', '/platform/billing/settings'],
  ];

  it.each(PLATFORM_WRITES)('refuses a school administrator %s %s', async (method, path) => {
    const res = await admin[method](path).send({ reason: 'x', purchaseOrderNumber: 'x' });

    // 403, never 404 and never a validation error: the refusal has to happen
    // before the route does any work, or the shape of the error becomes an
    // oracle for which ids exist.
    expect(res.status).toBe(403);
  });

  const PLATFORM_READS = [
    '/platform/billing/packages',
    '/platform/billing/subscriptions',
    '/platform/billing/requests',
    '/platform/billing/payments',
    '/platform/billing/invoices',
    '/platform/billing/quotations',
    '/platform/billing/settings',
  ];

  it.each(PLATFORM_READS)('refuses a school administrator GET %s', async (path) => {
    expect((await admin.get(path)).status).toBe(403);
  });

  it('refuses a system admin’s own permissions to a school admin even inside their own school', async () => {
    // The header is theirs, so no mismatch is raised — but the permission is
    // still absent, which is the check that has to hold.
    const res = await admin
      .post('/platform/billing/packages')
      .set('x-school-id', String(fx.schoolA._id))
      .send(aPackage());

    expect(res.status).toBe(403);
  });
});

describe('a tenant cannot take the platform’s steps by another route', () => {
  it('cannot confirm its own declared payment', async () => {
    const { invoice } = await anInvoice();

    const payment = (
      await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration())
    ).body.data;

    expect(
      (await admin.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})).status,
    ).toBe(403);

    const after = await Payment.findOne({ publicId: payment.publicId }).lean();
    expect(after.status).toBe('DECLARED');
  });

  it('cannot hold `payment.confirm` at all — it is an escalating permission', async () => {
    const { ESCALATING_PERMISSIONS, PERMISSIONS } = await import(
      '../../src/constants/permissions.js'
    );
    const { ROLE_PERMISSIONS } = await import('../../src/constants/roles.js');

    expect(ESCALATING_PERMISSIONS).toContain(PERMISSIONS.PAYMENT_CONFIRM);

    for (const role of [
      ROLES.SCHOOL_ADMIN,
      ROLES.TRANSPORT_MANAGER,
      ROLES.CONTRACTOR_ADMIN,
      ROLES.TEACHER,
      ROLES.PARENT,
      ROLES.DRIVER,
      ROLES.CARETAKER,
    ]) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.PAYMENT_CONFIRM);
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.SUBSCRIPTION_MANAGE);
    }
  });

  it('cannot mint itself a subscription by granting the permission to a new account', async () => {
    // `userService` refuses to hand out more than the creator holds.
    const res = await admin.post('/users').send({
      email: `puppet.${Math.random().toString(36).slice(2, 8)}@alpha.test`,
      firstName: 'Puppet',
      lastName: 'Account',
      role: ROLES.SCHOOL_ADMIN,
      extraPermissions: ['payment.confirm', 'subscription.manage', 'platform.cross_tenant'],
    });

    if (res.status === 201) {
      const created = await (await import('../../src/models/User.js')).User.findOne({
        publicId: res.body.data.user?.publicId ?? res.body.data.publicId,
      }).lean();

      expect(created?.extraPermissions ?? []).not.toContain('payment.confirm');
      expect(created?.extraPermissions ?? []).not.toContain('subscription.manage');
      expect(created?.extraPermissions ?? []).not.toContain('platform.cross_tenant');
    } else {
      expect([400, 403]).toContain(res.status);
    }
  });

  it('cannot start a term by withdrawing and re-requesting in a loop', async () => {
    const pkg = await createPackage(aPackage());

    for (let i = 0; i < 3; i += 1) {
      const request = (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' }))
        .body.data;
      await admin.post(`/billing/requests/${request.publicId}/withdraw`).send({});
    }

    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('cannot take a paid package as a trial by calling it one', async () => {
    const paid = await createPackage(aPackage());

    // `kind` is derived server-side; sending it changes nothing.
    const res = await admin
      .post('/billing/requests')
      .send({ packageId: paid.publicId, term: 'ONE_YEAR', kind: 'TRIAL', trial: true, isTrial: true });

    expect(res.status).toBe(201);
    expect(res.body.data.kind).toBe('NEW');
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('cannot take a second trial by racing two requests at once', async () => {
    const trial = await createPackage(aPackage({ isTrial: true, trialDays: 7 }));

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        admin.post('/billing/requests').send({ packageId: trial.publicId, term: 'ONE_YEAR' }),
      ),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id, isTrial: true })).toBe(1);
  });

  it('cannot open two requests at once by racing them', async () => {
    const pkg = await createPackage(aPackage());

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' }),
      ),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(
      await SubscriptionRequest.countDocuments({ schoolId: fx.schoolA._id, status: 'SUBMITTED' }),
    ).toBe(1);
  });

  it('refuses a teacher and a parent the billing verbs entirely', async () => {
    const pkg = await createPackage(aPackage());

    for (const caller of [teacher, parent]) {
      expect((await caller.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })).status).toBe(
        403,
      );
      expect((await caller.get('/billing')).status).toBe(403);
    }
  });

  it('refuses a transport manager the right to buy anything', async () => {
    await createTestUser({
      school: fx.schoolA,
      role: ROLES.TRANSPORT_MANAGER,
      email: 'tm@alpha.test',
    });
    const tm = authed((await login('tm@alpha.test')).accessToken);
    const pkg = await createPackage(aPackage());

    expect((await tm.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })).status).toBe(403);
  });
});

/* ========================================================================== */
/* 2 — can a tenant pay less than it owes?                                    */
/* ========================================================================== */

describe('the price cannot be tampered with', () => {
  it('ignores a price sent with the request', async () => {
    const pkg = await createPackage(aPackage());

    const request = (
      await admin.post('/billing/requests').send({
        packageId: pkg.publicId,
        term: 'ONE_YEAR',
        pricePerYearPaise: 1,
        netPaise: 1,
        grossPaise: 1,
        discountPercent: 99,
        quoted: { netPaise: 1, packageName: 'Free', years: 10 },
      })
    ).body.data;

    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    expect(quoted.request.quoted.netPaise).toBe(120_000);
    // The server's own arithmetic throughout: ₹1,200 plus the platform's
    // default 18% tax, and nothing the body carried.
    expect(quoted.quotation.subtotalPaise).toBe(120_000);
    expect(quoted.quotation.totalPaise).toBe(141_600);
  });

  it('ignores a status or a school sent with the request', async () => {
    const pkg = await createPackage(aPackage());

    const res = await admin.post('/billing/requests').send({
      packageId: pkg.publicId,
      status: 'ACTIVATED',
      schoolId: String(fx.schoolB._id),
      subscriptionId: 'SUB-FAKE',
      number: 'REQ-0000-0001',
    });

    // A `schoolId` that disagrees with the principal is a cross-tenant
    // attempt, not a field to be ignored quietly.
    expect(res.status).toBe(403);

    const smuggled = await SubscriptionRequest.findOne({ schoolId: fx.schoolB._id }).lean();
    expect(smuggled).toBeNull();
  });

  it('ignores a forged status when the school is its own', async () => {
    const pkg = await createPackage(aPackage());

    const res = await admin
      .post('/billing/requests')
      .send({
        packageId: pkg.publicId,
        term: 'ONE_YEAR',
        status: 'ACTIVATED',
        activatedAt: new Date().toISOString(),
      });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('SUBMITTED');
    expect(res.body.data.activatedAt).toBeFalsy();
  });

  it('refuses a term the package is not sold on', async () => {
    const pkg = await createPackage(aPackage({ terms: [{ term: 'ONE_YEAR', discountPercent: 0 }] }));

    const res = await admin
      .post('/billing/requests')
      .send({ packageId: pkg.publicId, term: 'THREE_YEARS' });

    expect(res.status).toBe(422);
  });

  it('refuses a term that is not a term at all', async () => {
    const pkg = await createPackage(aPackage());

    expect(
      (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'TEN_YEARS' }))
        .status,
    ).toBe(422);
  });

  it('refuses a withdrawn package, and does not confirm it exists', async () => {
    const pkg = await createPackage(aPackage());
    await ops.patch(`/platform/billing/packages/${pkg.publicId}`).send({ isActive: false });

    const res = await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    expect(res.status).toBe(404);
  });

  it('refuses a private package the school was never shown', async () => {
    const pkg = await createPackage(aPackage({ isPublic: false, pricePerYearPaise: 1 }));

    expect((await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })).status).toBe(
      404,
    );
  });

  it('does not let a catalogue edit after the quote change what is owed', async () => {
    const pkg = await createPackage(aPackage());
    const request = (
      await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })
    ).body.data;

    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    // Cut the catalogue price to a paisa *after* the offer was made.
    await ops.patch(`/platform/billing/packages/${pkg.publicId}`).send({ pricePerYearPaise: 1 });

    const { invoice } = await (async () => {
      const q = await Quotation.findOne({ schoolId: fx.schoolA._id }).lean();
      await admin
        .post(`/billing/quotations/${q.publicId}/accept`)
        .send({ purchaseOrderNumber: 'PO-1' });
      return (await ops.post(`/platform/billing/requests/${request.publicId}/invoice`).send({}))
        .body.data;
    })();

    expect(invoice.totalPaise).toBe(quoted.quotation.totalPaise);
    expect(invoice.subtotalPaise).toBe(120_000);
  });
});

describe('a payment cannot be inflated, forged or replayed', () => {
  it('refuses a declaration larger than the invoice', async () => {
    const { invoice } = await anInvoice();

    const res = await admin
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration({ amountPaise: invoice.totalPaise + 1 }));

    expect(res.status).toBe(422);
  });

  it('refuses a zero or negative declaration', async () => {
    const { invoice } = await anInvoice();

    for (const amountPaise of [0, -1, -100_000]) {
      const res = await admin
        .post(`/billing/invoices/${invoice.publicId}/payments`)
        .send(aDeclaration({ amountPaise }));

      expect(res.status).toBe(422);
    }
  });

  it('refuses a fractional amount rather than rounding it in the school’s favour', async () => {
    const { invoice } = await anInvoice();

    const res = await admin
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration({ amountPaise: 100.6 }));

    expect(res.status).toBe(422);
  });

  it('refuses a declaration with a status or a confirmation on it', async () => {
    const { invoice } = await anInvoice();

    const res = await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(
      aDeclaration({
        status: 'CONFIRMED',
        confirmedAt: new Date().toISOString(),
        confirmedAmountPaise: 999_999,
        confirmedBy: String(fx.adminA._id),
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('DECLARED');
    expect(res.body.data.confirmedAt).toBeFalsy();

    const settled = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    expect(settled.amountPaidPaise).toBe(0);
    expect(settled.status).toBe('ISSUED');
  });

  it('records one claim per transfer, however many times the form is submitted', async () => {
    const { invoice } = await anInvoice();
    const body = aDeclaration({ amountPaise: 1_000 });

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(body),
      ),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);

    const stored = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    expect(await Payment.countDocuments({ invoiceId: stored._id })).toBe(1);
  });

  it('refuses a second declaration once the full amount is already claimed', async () => {
    const { invoice } = await anInvoice();

    await admin
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration({ amountPaise: invoice.totalPaise }));

    const second = await admin
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration({ amountPaise: invoice.totalPaise }));

    expect(second.status).toBe(409);
    expect(second.body.error.details.reason).toBe('ALREADY_DECLARED');
  });

  it('credits an invoice once however many times a confirmation is retried', async () => {
    const { invoice } = await anInvoice();

    const payment = (
      await admin
        .post(`/billing/invoices/${invoice.publicId}/payments`)
        .send(aDeclaration({ amountPaise: invoice.totalPaise }))
    ).body.data;

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({}),
      ),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);

    const settled = await Invoice.findOne({ publicId: invoice.publicId }).lean();
    // Summed from the confirmed rows, never incremented — so a retry cannot
    // credit the school twice.
    expect(settled.amountPaidPaise).toBe(settled.totalPaise);

    expect(
      await Subscription.countDocuments({
        schoolId: fx.schoolA._id,
        status: { $in: ['ACTIVE', 'TRIAL'] },
      }),
    ).toBe(1);
  });

  it('refuses to confirm a payment twice even sequentially', async () => {
    const { invoice } = await anInvoice();

    const payment = (
      await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration())
    ).body.data;

    expect(
      (await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})).status,
    ).toBe(200);
    expect(
      (await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})).status,
    ).toBe(409);
  });

  it('refuses a declaration against a voided invoice', async () => {
    const { invoice } = await anInvoice();
    await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/void`)
      .send({ reason: 'Raised in error.' });

    expect(
      (await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration()))
        .status,
    ).toBe(409);
  });

  it('refuses to confirm a payment whose invoice was voided underneath it', async () => {
    const { invoice } = await anInvoice();

    const payment = (
      await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration())
    ).body.data;

    await ops
      .post(`/platform/billing/invoices/${invoice.publicId}/void`)
      .send({ reason: 'Withdrawn.' });

    expect(
      (await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})).status,
    ).toBe(409);
  });

  it('does not let a rejected payment start a term', async () => {
    const { invoice } = await anInvoice();

    const payment = (
      await admin
        .post(`/billing/invoices/${invoice.publicId}/payments`)
        .send(aDeclaration({ amountPaise: invoice.totalPaise }))
    ).body.data;

    await ops
      .post(`/platform/billing/payments/${payment.publicId}/reject`)
      .send({ reason: 'Nothing arrived.' });

    expect(await Subscription.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
    expect(
      (await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({})).status,
    ).toBe(409);
  });
});

/* ========================================================================== */
/* 3 — can a tenant see another tenant?                                       */
/* ========================================================================== */

describe('tenant isolation across every billing document', () => {
  it('does not return another school’s invoice on its own billing page', async () => {
    await anInvoice({ as: admin });

    const mine = (await adminB.get('/billing')).body.data;

    expect(mine.invoices).toHaveLength(0);
  });

  it('refuses to declare a payment against another school’s invoice — as not found', async () => {
    const { invoice } = await anInvoice({ as: admin });

    const res = await adminB
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration());

    expect(res.status).toBe(404);
    expect(await Payment.countDocuments({})).toBe(0);
  });

  it('refuses to accept another school’s quotation — as not found', async () => {
    const pkg = await createPackage(aPackage());
    const request = (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })).body
      .data;
    const quoted = (
      await ops.post(`/platform/billing/requests/${request.publicId}/quote`).send({})
    ).body.data;

    const res = await adminB
      .post(`/billing/quotations/${quoted.quotation.publicId}/accept`)
      .send({ purchaseOrderNumber: 'PO-STOLEN' });

    expect(res.status).toBe(404);

    const after = await Quotation.findOne({ publicId: quoted.quotation.publicId }).lean();
    expect(after.status).toBe('SENT');
    expect(after.purchaseOrderNumber).toBeFalsy();
  });

  it('refuses to withdraw another school’s request — as not found', async () => {
    const pkg = await createPackage(aPackage());
    const request = (await admin.post('/billing/requests').send({ packageId: pkg.publicId, term: 'ONE_YEAR' })).body
      .data;

    expect(
      (await adminB.post(`/billing/requests/${request.publicId}/withdraw`).send({})).status,
    ).toBe(404);

    const after = await SubscriptionRequest.findOne({ publicId: request.publicId }).lean();
    expect(after.status).toBe('SUBMITTED');
  });

  it('does not list another school’s requests, quotations or payments', async () => {
    const { invoice } = await anInvoice({ as: admin });
    await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration());

    expect((await adminB.get('/billing/requests')).body.data).toHaveLength(0);
    expect((await adminB.get('/billing/quotations')).body.data).toHaveLength(0);
    expect((await adminB.get('/billing/payments')).body.data).toHaveLength(0);
  });

  it('ignores a schoolId smuggled into the query string', async () => {
    await anInvoice({ as: admin });

    const res = await api()
      .get(`${base}/billing/requests?schoolId=${fx.schoolA._id}`)
      .set('Authorization', `Bearer ${(await login('admin@beta.test')).accessToken}`);

    // `resolveTenant` treats a disagreeing schoolId as an attempt, not a filter.
    expect([403, 200]).toContain(res.status);
    if (res.status === 200) expect(res.body.data).toHaveLength(0);
  });

  it('logs an x-school-id crossing as a security event rather than serving it', async () => {
    const pkg = await createPackage(aPackage());

    const res = await admin
      .post('/billing/requests')
      .set('x-school-id', String(fx.schoolB._id))
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });

    expect(res.status).toBe(403);

    const logs = await waitForLogs(SecurityLog, {
      event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT,
    });
    expect(logs.length).toBeGreaterThan(0);

    expect(await SubscriptionRequest.countDocuments({ schoolId: fx.schoolB._id })).toBe(0);
  });

  it('does not leak a school name through another school’s access endpoint', async () => {
    const res = await adminB.get('/billing/access');

    expect(res.status).toBe(200);
    expect(res.body.data.schoolName).toBe('Beta International School');
  });
});

/* ========================================================================== */
/* 4 — the shapes that are not about tenancy                                  */
/* ========================================================================== */

describe('input handling', () => {
  it('refuses an operator-shaped object where an id belongs', async () => {
    const res = await admin
      .post('/billing/requests')
      .send({ packageId: { $ne: null }, term: 'ONE_YEAR' });

    expect(res.status).toBe(422);
  });

  it('refuses an array where an id belongs', async () => {
    expect(
      (await admin.post('/billing/requests').send({ packageId: ['PKG-AAAAAA'] })).status,
    ).toBe(422);
  });

  it('does not treat a regex in a status filter as a query', async () => {
    const res = await admin.get('/billing/requests?status[$regex]=.*');

    expect(res.status).toBe(422);
  });

  it('refuses an absurdly long reference rather than storing it', async () => {
    const { invoice } = await anInvoice();

    const res = await admin
      .post(`/billing/invoices/${invoice.publicId}/payments`)
      .send(aDeclaration({ reference: 'A'.repeat(5_000) }));

    expect(res.status).toBe(422);
  });

  it('refuses a payment with no reference to check against', async () => {
    const { invoice } = await anInvoice();

    const { reference: _dropped, ...noReference } = aDeclaration();

    expect(
      (await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(noReference)).status,
    ).toBe(422);
  });

  it('refuses a method that is not one of ours', async () => {
    const { invoice } = await anInvoice();

    expect(
      (
        await admin
          .post(`/billing/invoices/${invoice.publicId}/payments`)
          .send(aDeclaration({ method: 'CRYPTO' }))
      ).status,
    ).toBe(422);
  });

  it('stores a script tag as text rather than interpreting it anywhere', async () => {
    const pkg = await createPackage(aPackage());

    const res = await admin.post('/billing/requests').send({
      packageId: pkg.publicId,
      term: 'ONE_YEAR',
      notes: '<script>fetch("//evil")</script>',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.notes).toBe('<script>fetch("//evil")</script>');
  });
});

describe('the trail', () => {
  it('records who asked, who quoted and who confirmed', async () => {
    const { invoice, request } = await anInvoice();

    const payment = (
      await admin
        .post(`/billing/invoices/${invoice.publicId}/payments`)
        .send(aDeclaration({ amountPaise: invoice.totalPaise }))
    ).body.data;

    await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({});

    const actions = await AuditLog.find({ schoolId: fx.schoolA._id }).lean();
    const seen = new Set(actions.map((a) => a.action));

    expect(seen).toContain(AUDIT_ACTION.SUBSCRIPTION_REQUESTED);
    expect(seen).toContain(AUDIT_ACTION.QUOTATION_ISSUED);
    expect(seen).toContain(AUDIT_ACTION.QUOTATION_ACCEPTED);
    expect(seen).toContain(AUDIT_ACTION.INVOICE_ISSUED);
    expect(seen).toContain(AUDIT_ACTION.PAYMENT_DECLARED);
    expect(seen).toContain(AUDIT_ACTION.PAYMENT_CONFIRMED);
    expect(seen).toContain(AUDIT_ACTION.SUBSCRIPTION_CREATED);

    const requested = actions.find((a) => a.action === AUDIT_ACTION.SUBSCRIPTION_REQUESTED);
    expect(requested.target.label).toBe(request.number);
  });

  it('never writes a password, a token or a hash into a billing audit row', async () => {
    const { invoice } = await anInvoice();
    await admin.post(`/billing/invoices/${invoice.publicId}/payments`).send(aDeclaration());

    const rows = await AuditLog.find({ schoolId: fx.schoolA._id }).lean();
    const text = JSON.stringify(rows);

    expect(text).not.toMatch(/passwordHash|accessToken|refreshToken|Bearer /i);
  });
});

/* ========================================================================== */
/* 5 — the gate itself                                                        */
/* ========================================================================== */

describe('the restriction cannot be stepped around', () => {
  async function restricted() {
    const pkg = await createPackage(aPackage());
    const { invoice } = await anInvoice({ pkg });

    const payment = (
      await admin
        .post(`/billing/invoices/${invoice.publicId}/payments`)
        .send(aDeclaration({ amountPaise: invoice.totalPaise }))
    ).body.data;

    await ops.post(`/platform/billing/payments/${payment.publicId}/confirm`).send({});

    await Subscription.updateOne(
      { schoolId: fx.schoolA._id, status: 'ACTIVE' },
      { $set: { endsOn: new Date(Date.now() - 90 * 86_400_000), graceDays: 0 } },
    );
    const { sweepExpiringSubscriptions } = await import(
      '../../src/jobs/subscriptionExpiry.js'
    );
    await sweepExpiringSubscriptions();
    forgetAccess();

    return pkg;
  }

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

  it('refuses the write however the verb is spelled', async () => {
    await restricted();

    expect((await admin.post('/buses').send(aBus())).status).toBe(402);
    expect((await admin.post('/routes').send({ name: 'R1', code: 'R1' })).status).toBe(402);
    expect(
      (
        await admin.post('/users').send({
          email: 'x@alpha.test',
          firstName: 'X',
          role: ROLES.TEACHER,
        })
      ).status,
    ).toBe(402);
  });

  it('is not lifted by an x-school-id header naming its own school', async () => {
    await restricted();

    const res = await admin
      .post('/buses')
      .set('x-school-id', String(fx.schoolA._id))
      .send(aBus());

    expect(res.status).toBe(402);
  });

  it('is not lifted by a method override header', async () => {
    await restricted();

    const res = await api()
      .post(`${base}/buses`)
      .set('Authorization', `Bearer ${(await login('admin@alpha.test')).accessToken}`)
      .set('X-HTTP-Method-Override', 'GET')
      .send(aBus());

    expect(res.status).toBe(402);
  });

  it('is not lifted by a path that merely starts with an exempt word', async () => {
    await restricted();

    // `/billing` is exempt; `/billingx` must not be, and neither must a
    // traversal that reads as one.
    const res = await api()
      .post(`${base}/buses?from=/billing`)
      .set('Authorization', `Bearer ${(await login('admin@alpha.test')).accessToken}`)
      .send(aBus());

    expect(res.status).toBe(402);
  });

  it('applies to every school-scoped role, not just the administrator', async () => {
    await restricted();

    await createTestUser({
      school: fx.schoolA,
      role: ROLES.TRANSPORT_MANAGER,
      email: 'tm2@alpha.test',
    });
    const tm = authed((await login('tm2@alpha.test')).accessToken);

    const res = await tm.patch(`/buses/${'0'.repeat(24)}`).send({ capacity: 10 });

    expect(res.status).toBe(402);
  });

  it('still refuses a write that the role could not make anyway, without leaking which', async () => {
    await restricted();

    const res = await parent.post('/buses').send(aBus());

    // Either answer is safe; what must not happen is a 201.
    expect([402, 403]).toContain(res.status);
  });
});
