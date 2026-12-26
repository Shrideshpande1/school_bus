/**
 * Billing (`SA-08`–`SA-11`, `SA-15`, `SA-18`–`SA-20`, `SC-19`).
 *
 * Two planes in one file, because they are two views of one subject:
 *
 *   `/platform/billing/...`  the system admin's: the catalogue, who is on
 *                            what, and the documents. Mounted under
 *                            `/platform`, which is hoisted above the
 *                            tenant-scoped routers in `index.js` precisely
 *                            because it is meaningful without a school.
 *
 *   `/billing/...`           a school's own: what we are on, what we are
 *                            using, and our invoices. Tenant-scoped like
 *                            every other school route, and read-only — a
 *                            school cannot sell itself a package.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { recordAudit } from '../../services/auditService.js';
import { PlatformSettings } from '../../models/PlatformSettings.js';
import {
  AUDIT_ACTION,
  EXPIRY_ACTION,
  INVOICE_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  REQUEST_STATUS,
  SUBSCRIPTION_STATUS,
  SUBSCRIPTION_TERM,
} from '../../constants/domain.js';
import * as billing from '../../services/billingService.js';
import * as sale from '../../services/saleService.js';
import * as entitlements from '../../services/entitlementService.js';
import { accessFor } from '../../services/accessService.js';

const docId = z.object({ id: z.string().trim().min(3).max(24) });
const schoolParam = z.object({ schoolId: objectId });

/** Money arrives as paise, as an integer. Never as a rupee float. */
const paise = z.coerce.number().int().min(0);

/* ========================================================================== */
/* The platform plane                                                         */
/* ========================================================================== */

export const platformBillingRoutes = Router();
platformBillingRoutes.use(authenticate);

/**
 * No `resolveTenant`: every route here is cross-tenant by nature, and
 * `platform.cross_tenant` is the permission that says so. Mounted under
 * `/platform` where that is already the rule.
 */
const platformOnly = authorize(P.CROSS_TENANT_ACCESS);

/* Settings (`SA-15`) ------------------------------------------------------- */

platformBillingRoutes.get(
  '/settings',
  platformOnly,
  authorize(P.SYSTEM_SETTINGS_MANAGE),
  asyncHandler(async (req, res) => ok(res, await PlatformSettings.current())),
);

platformBillingRoutes.patch(
  '/settings',
  writeLimiter,
  platformOnly,
  authorize(P.SYSTEM_SETTINGS_MANAGE),
  validate({
    body: z.object({
      platformName: z.string().trim().max(120).optional(),
      supportEmail: z.string().trim().email().max(254).optional(),
      supportPhone: z.string().trim().max(20).optional(),
      billing: z
        .object({
          legalName: z.string().trim().max(200).optional(),
          address: z.string().trim().max(500).optional(),
          taxId: z.string().trim().max(40).optional(),
          defaultTaxRatePercent: z.coerce.number().min(0).max(100).optional(),
          paymentTermsDays: z.coerce.number().int().min(1).max(180).optional(),
          quotationValidDays: z.coerce.number().int().min(1).max(365).optional(),
          bankDetails: z.string().trim().max(1000).optional(),
        })
        .optional(),
      defaults: z
        .object({
          trialDays: z.coerce.number().int().min(0).max(365).optional(),
          renewalNoticeDays: z.coerce.number().int().min(1).max(180).optional(),
          graceDays: z.coerce.number().int().min(0).max(180).optional(),
        })
        .optional(),
      flags: z
        .object({
          allowSelfSignup: z.boolean().optional(),
          maintenanceMode: z.boolean().optional(),
          maintenanceMessage: z.string().trim().max(500).optional(),
        })
        .optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    /*
     * `$set` with dotted paths so a partial update merges rather than
     * replacing a whole nested object — sending one billing field must not
     * reset the other six, the same rule `PATCH /school` follows.
     */
    const flatten = (obj, prefix = '') =>
      Object.entries(obj).reduce((acc, [key, value]) => {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return { ...acc, ...flatten(value, `${prefix}${key}.`) };
        }
        return { ...acc, [`${prefix}${key}`]: value };
      }, {});

    const updated = await PlatformSettings.findOneAndUpdate(
      { key: 'platform' },
      { $set: { ...flatten(req.body), updatedBy: req.user.id } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();

    await recordAudit({
      action: AUDIT_ACTION.PLATFORM_SETTINGS_CHANGED,
      req,
      schoolId: null,
      target: { type: 'PlatformSettings', id: updated._id, label: 'Platform settings' },
      context: { changed: Object.keys(flatten(req.body)) },
    });

    return ok(res, updated);
  }),
);

/* The catalogue (`SA-18`) -------------------------------------------------- */

const termOption = z.object({
  term: z.enum(Object.values(SUBSCRIPTION_TERM)),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
});

const packageBody = z.object({
  name: z.string().trim().min(1).max(80),
  code: z.string().trim().min(1).max(40),
  description: z.string().trim().max(1000).optional(),
  pricePerYearPaise: paise,
  setupFeePaise: paise.optional(),
  terms: z.array(termOption).min(1).max(3),
  limits: z
    .object({
      maxStudents: z.coerce.number().int().min(0).nullable().optional(),
      maxBuses: z.coerce.number().int().min(0).nullable().optional(),
      maxStaff: z.coerce.number().int().min(0).nullable().optional(),
    })
    .optional(),
  features: z
    .object({
      liveTracking: z.boolean().optional(),
      routeDeviation: z.boolean().optional(),
      emergencyAlerts: z.boolean().optional(),
      contractorPortal: z.boolean().optional(),
      advancedReports: z.boolean().optional(),
      whatsappNotifications: z.boolean().optional(),
    })
    .optional(),
  trialDays: z.coerce.number().int().min(0).max(365).optional(),
  /** This package *is* the trial a school can start for itself (`SA-24`). */
  isTrial: z.boolean().optional(),
  /** Off keeps it sellable by us and invisible to schools browsing. */
  isPublic: z.boolean().optional(),
  sortOrder: z.coerce.number().int().optional(),
  isActive: z.boolean().optional(),
});

platformBillingRoutes.get(
  '/packages',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({ query: z.object({ includeInactive: z.coerce.boolean().optional() }) }),
  asyncHandler(async (req, res) => ok(res, await billing.listPackages(req.query))),
);

platformBillingRoutes.get(
  '/packages/:id/quote',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({ params: docId }),
  asyncHandler(async (req, res) => ok(res, await billing.quotePackage(req.params.id))),
);

platformBillingRoutes.post(
  '/packages',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ body: packageBody }),
  asyncHandler(async (req, res) =>
    created(res, await billing.createPackage(contextFrom(req), req.body, { req })),
  ),
);

platformBillingRoutes.patch(
  '/packages/:id',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ params: docId, body: packageBody.partial() }),
  asyncHandler(async (req, res) =>
    ok(res, await billing.updatePackage(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/* Subscriptions (`SA-08`, `SA-09`, `SA-19`) -------------------------------- */

platformBillingRoutes.get(
  '/subscriptions',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({
    query: z.object({
      status: z.enum(Object.values(SUBSCRIPTION_STATUS)).optional(),
      expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
      limit: z.coerce.number().int().positive().max(500).default(100),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await billing.listSubscriptions(req.query))),
);

platformBillingRoutes.post(
  '/schools/:schoolId/subscription',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: schoolParam,
    body: z.object({
      packageId: z.string().trim().min(3).max(24),
      term: z.enum(Object.values(SUBSCRIPTION_TERM)),
      startsOn: z.coerce.date().optional(),
      /** A trial is a subscription with no money on it (`SA-09`). */
      trial: z.boolean().optional(),
      expiryAction: z.enum(Object.values(EXPIRY_ACTION)).optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(
      res,
      await billing.subscribe(contextFrom(req), req.params.schoolId, req.body, { req }),
    ),
  ),
);

platformBillingRoutes.get(
  '/schools/:schoolId/subscription',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({ params: schoolParam }),
  asyncHandler(async (req, res) => ok(res, await billing.subscriptionFor(req.params.schoolId))),
);

platformBillingRoutes.post(
  '/subscriptions/:id/cancel',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ params: docId, body: z.object({ reason: z.string().trim().max(500).optional() }) }),
  asyncHandler(async (req, res) =>
    ok(res, await billing.cancelSubscription(contextFrom(req), req.params.id, req.body.reason, { req })),
  ),
);

/* Quotations and invoices (`SA-20`, `SA-11`) ------------------------------- */

const lineBody = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: z.coerce.number().min(0).default(1),
  unitPricePaise: paise,
  amountPaise: paise,
});

platformBillingRoutes.get(
  '/quotations',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({ query: z.object({ schoolId: objectId.optional(), status: z.string().optional() }) }),
  asyncHandler(async (req, res) => ok(res, await billing.listQuotations(req.query))),
);

platformBillingRoutes.post(
  '/schools/:schoolId/quotations',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: schoolParam,
    body: z.object({
      subscriptionId: z.string().trim().min(3).max(24).optional(),
      lines: z.array(lineBody).max(50).optional(),
      taxRatePercent: z.coerce.number().min(0).max(100).optional(),
      validUntil: z.coerce.date().optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(
      res,
      await billing.createQuotation(contextFrom(req), req.params.schoolId, req.body, { req }),
    ),
  ),
);

platformBillingRoutes.post(
  '/quotations/:id/accept',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: docId,
    body: z.object({
      purchaseOrderNumber: z.string().trim().min(1).max(60),
      purchaseOrderDate: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await billing.acceptQuotation(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

platformBillingRoutes.get(
  '/invoices',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({
    query: z.object({
      schoolId: objectId.optional(),
      status: z.enum(Object.values(INVOICE_STATUS)).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await billing.listInvoices(req.query))),
);

platformBillingRoutes.post(
  '/schools/:schoolId/invoices',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: schoolParam,
    body: z.object({
      quotationId: z.string().trim().min(3).max(24).optional(),
      subscriptionId: z.string().trim().min(3).max(24).optional(),
      purchaseOrderNumber: z.string().trim().max(60).optional(),
      taxRatePercent: z.coerce.number().min(0).max(100).optional(),
      dueOn: z.coerce.date().optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(
      res,
      await billing.createInvoice(contextFrom(req), req.params.schoolId, req.body, { req }),
    ),
  ),
);

platformBillingRoutes.post(
  '/invoices/:id/pay',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: docId,
    body: z.object({
      amountPaise: paise.optional(),
      method: z.enum(Object.values(PAYMENT_METHOD)).optional(),
      reference: z.string().trim().max(120).optional(),
      paidAt: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.recordConfirmedPayment(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

platformBillingRoutes.post(
  '/invoices/:id/void',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ params: docId, body: z.object({ reason: z.string().trim().min(1).max(500) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await billing.voidInvoice(contextFrom(req), req.params.id, req.body.reason, { req })),
  ),
);

/* Requests — the school's half of the sale (`SA-24`) ----------------------- */

platformBillingRoutes.get(
  '/requests',
  platformOnly,
  authorize(P.SUBSCRIPTION_VIEW),
  validate({
    query: z.object({
      schoolId: objectId.optional(),
      status: z.enum(Object.values(REQUEST_STATUS)).optional(),
      open: z.coerce.boolean().optional(),
      limit: z.coerce.number().int().positive().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await sale.listRequests(req.query))),
);

/**
 * Answer a request with a price.
 *
 * The body carries no money at all — not the package, not the term, not an
 * amount. Everything chargeable is read from the request and the catalogue
 * server-side, so an operator cannot quote a figure the catalogue does not
 * support and a tampered body has nothing to tamper with.
 */
platformBillingRoutes.post(
  '/requests/:id/quote',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: docId,
    body: z.object({
      taxRatePercent: z.coerce.number().min(0).max(100).optional(),
      validUntil: z.coerce.date().optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await sale.quoteRequest(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

platformBillingRoutes.post(
  '/requests/:id/reject',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ params: docId, body: z.object({ reason: z.string().trim().min(1).max(500) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.rejectRequest(contextFrom(req), req.params.id, req.body.reason, { req })),
  ),
);

platformBillingRoutes.post(
  '/requests/:id/invoice',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({
    params: docId,
    body: z.object({
      dueOn: z.coerce.date().optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await sale.invoiceRequest(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/**
 * Finish a sale whose money is in but whose term never started.
 *
 * The manual half of the safety net in `confirmPayment`: activation is
 * attempted there and never allowed to undo the confirmation, so a failure
 * leaves a settled invoice with no subscription behind it. This is how that
 * is cleared, and it refuses unless the invoice really is paid — it is a
 * repair, not a second way to be given a year.
 */
platformBillingRoutes.post(
  '/requests/:id/activate',
  writeLimiter,
  platformOnly,
  authorize(P.SUBSCRIPTION_MANAGE),
  validate({ params: docId }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.activateSettledRequest(contextFrom(req), req.params.id, { req })),
  ),
);

/* Payments — the tab where money is confirmed (`SA-25`) -------------------- */

platformBillingRoutes.get(
  '/payments',
  platformOnly,
  authorize(P.PAYMENT_VIEW),
  validate({
    query: z.object({
      schoolId: objectId.optional(),
      status: z.enum(Object.values(PAYMENT_STATUS)).optional(),
      limit: z.coerce.number().int().positive().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await sale.listPayments(req.query))),
);

/**
 * The money arrived.
 *
 * `payment.confirm`, which is in `ESCALATING_PERMISSIONS` and held by no
 * tenant role. This is the request that turns a sentence typed into a form
 * into a year of service, and it is the single most sensitive write in the
 * billing subsystem.
 */
platformBillingRoutes.post(
  '/payments/:id/confirm',
  writeLimiter,
  platformOnly,
  authorize(P.PAYMENT_CONFIRM),
  validate({
    params: docId,
    body: z.object({
      /** What actually landed, if it differs from what they declared. */
      amountPaise: paise.optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.confirmPayment(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

platformBillingRoutes.post(
  '/payments/:id/reject',
  writeLimiter,
  platformOnly,
  authorize(P.PAYMENT_CONFIRM),
  validate({ params: docId, body: z.object({ reason: z.string().trim().min(1).max(500) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.rejectPayment(contextFrom(req), req.params.id, req.body.reason, { req })),
  ),
);

/* ========================================================================== */
/* A school's own view (`SC-19`)                                              */
/* ========================================================================== */

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/**
 * Read-only, all of it.
 *
 * A school can see what it is on, what it is using and what it owes. It
 * cannot change any of them: selling is the platform's act, and a tenant
 * that could edit its own limits would not have limits.
 */
router.get(
  '/billing',
  authorize(P.SUBSCRIPTION_VIEW),
  asyncHandler(async (req, res) => {
    const ctx = contextFrom(req);

    const [subscription, usage, invoices] = await Promise.all([
      billing.subscriptionFor(ctx.schoolId),
      entitlements.usageFor(ctx.schoolId),
      billing.listInvoices({ schoolId: ctx.schoolId, limit: 50 }),
    ]);

    return ok(res, { ...subscription, usage, invoices });
  }),
);

/**
 * What a school may do right now (`SA-26`).
 *
 * Gated on `school.view` rather than `subscription.view`, because every
 * shell asks for it on load to decide whether to show the restriction
 * banner, and a transport manager who cannot read invoices still needs to
 * know that saving a new bus is about to be refused.
 */
router.get(
  '/billing/access',
  authorize(P.SCHOOL_VIEW),
  asyncHandler(async (req, res) => ok(res, await accessFor(contextFrom(req).schoolId))),
);

/* The sale, from the school's side (`SA-24`, `SA-25`) ---------------------- */

/**
 * The catalogue, as a buyer sees it.
 *
 * Active and public packages only, each already priced on every term by the
 * server. A school browsing and a school being invoiced have to be looking
 * at arithmetic done in the same place, or the second will eventually
 * disagree with the first.
 */
router.get(
  '/billing/packages',
  authorize(P.SUBSCRIPTION_VIEW),
  asyncHandler(async (req, res) => ok(res, await sale.catalogueFor(contextFrom(req).schoolId))),
);

router.get(
  '/billing/requests',
  authorize(P.SUBSCRIPTION_VIEW),
  validate({ query: z.object({ status: z.enum(Object.values(REQUEST_STATUS)).optional() }) }),
  asyncHandler(async (req, res) =>
    ok(res, await sale.listRequests({ schoolId: contextFrom(req).schoolId, ...req.query })),
  ),
);

/**
 * Ask to be put on a package.
 *
 * Note what the body cannot carry: a price, a discount, a kind, a status, a
 * start date that is honoured, or a school. The package and the term are
 * both looked up and re-priced server-side, the kind is derived from what
 * the school is already on, and the tenant comes from the principal. The
 * only things a school actually supplies are which package, which term, and
 * a sentence of explanation.
 */
router.post(
  '/billing/requests',
  writeLimiter,
  authorize(P.SUBSCRIPTION_REQUEST),
  validate({
    body: z.object({
      packageId: z.string().trim().min(3).max(24),
      term: z.enum(Object.values(SUBSCRIPTION_TERM)).optional(),
      preferredStartOn: z.coerce.date().optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(
      res,
      await sale.createRequest(contextFrom(req), contextFrom(req).schoolId, req.body, { req }),
    ),
  ),
);

router.post(
  '/billing/requests/:id/withdraw',
  writeLimiter,
  authorize(P.SUBSCRIPTION_REQUEST),
  validate({ params: docId }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await sale.withdrawRequest(contextFrom(req), req.params.id, {
        schoolId: contextFrom(req).schoolId,
        req,
      }),
    ),
  ),
);

router.get(
  '/billing/quotations',
  authorize(P.SUBSCRIPTION_VIEW),
  asyncHandler(async (req, res) =>
    ok(res, await billing.listQuotations({ schoolId: contextFrom(req).schoolId })),
  ),
);

/**
 * Accept the offer, with the purchase-order number it produced.
 *
 * The buyer accepts, which is the obvious thing and was not possible: M11
 * put acceptance on the platform plane only, so a school's agreement had to
 * be typed in by the person selling to them. `schoolId` narrows the lookup,
 * so another school's quotation is not found rather than forbidden.
 */
router.post(
  '/billing/quotations/:id/accept',
  writeLimiter,
  authorize(P.SUBSCRIPTION_REQUEST),
  validate({
    params: docId,
    body: z.object({
      purchaseOrderNumber: z.string().trim().min(1).max(60),
      purchaseOrderDate: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await sale.acceptQuotation(contextFrom(req), req.params.id, req.body, {
        schoolId: contextFrom(req).schoolId,
        req,
      }),
    ),
  ),
);

router.get(
  '/billing/payments',
  authorize(P.PAYMENT_VIEW),
  asyncHandler(async (req, res) =>
    ok(res, await sale.listPayments({ schoolId: contextFrom(req).schoolId })),
  ),
);

/**
 * Tell us a transfer was made (`SA-25`).
 *
 * **This settles nothing.** It writes a claim with a bank reference against
 * it and notifies nobody's balance. A platform operator who can see the
 * money confirms it, and only that confirmation moves the invoice or starts
 * a term. The two are separate rows with separate permissions precisely
 * because collapsing them would let a tenant buy a year by typing a number.
 */
router.post(
  '/billing/invoices/:id/payments',
  writeLimiter,
  authorize(P.PAYMENT_DECLARE),
  validate({
    params: docId,
    body: z.object({
      amountPaise: paise.refine((v) => v > 0, 'A payment has to be for something.'),
      method: z.enum(Object.values(PAYMENT_METHOD)),
      /** A UTR, a cheque number — something an operator can look for. */
      reference: z.string().trim().min(3).max(120),
      paidOn: z.coerce.date(),
      notes: z.string().trim().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(
      res,
      await sale.declarePayment(
        contextFrom(req),
        contextFrom(req).schoolId,
        req.params.id,
        req.body,
        { req },
      ),
    ),
  ),
);

/**
 * Seats and features, on their own.
 *
 * Cheaper than the whole billing page and gated on `school.view` rather than
 * `subscription.view`, because an administrator adding their four hundredth
 * student needs to know the limit without being entitled to the invoices.
 */
router.get(
  '/billing/usage',
  authorize(P.SCHOOL_VIEW),
  asyncHandler(async (req, res) => ok(res, await entitlements.usageFor(contextFrom(req).schoolId))),
);

export default router;
