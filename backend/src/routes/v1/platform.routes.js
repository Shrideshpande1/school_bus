/**
 * Platform routes — the system-admin plane.
 *
 * Every route here reads across tenants, so every route carries
 * `requirePlatformScope` on top of its own permission. `requireTenant` is
 * deliberately absent: these endpoints are the ones that are meaningful
 * *without* a school, which is the opposite of the rest of the API.
 *
 * `resolveTenant` still runs, so a system admin who sends `x-school-id`
 * gets that cross-tenant access audited like anywhere else.
 */
import { Router } from 'express';
import { platformBillingRoutes } from './billing.routes.js';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requirePlatformScope } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId, paginationQuery } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  SCHOOL_STATUS,
  SECURITY_EVENT,
  AUDIT_ACTION,
  SUBSCRIPTION_TERM,
  ANNOUNCEMENT_KIND,
  BROADCAST_STATUS,
  NOTIFICATION_PRIORITY,
} from '../../constants/domain.js';
import { ERROR_SEVERITY, ERROR_CATEGORIES } from '../../constants/errorCodes.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import * as platform from '../../services/platformService.js';
import * as broadcasts from '../../services/broadcastService.js';
import * as analyticsService from '../../services/platformAnalyticsService.js';
import { recordClientError } from '../../services/errorLogService.js';

const router = Router();

/*
 * Billing (`M11`). Its own file, mounted here so it inherits `/platform`'s
 * position above the tenant-scoped routers — the catalogue and the
 * subscription list are meaningful without a school, which is the whole
 * reason this plane is hoisted.
 */
router.use('/billing', platformBillingRoutes);

/**
 * Where a frontend crash goes (`SA-07`, `PL-04`).
 *
 * Mounted **above** `requirePlatformScope`, deliberately: the whole point is
 * that a parent's white screen reaches the people who can fix it, and a
 * parent is the one role that will never hold `platform.cross_tenant`. It is
 * the only route in this file that is not the platform's own.
 *
 * Authenticated, though. A crash on the sign-in screen is therefore not
 * captured, and that is the trade taken knowingly: an unauthenticated write
 * endpoint on a product holding children's data is a spam and poisoning
 * vector, and an error log an anonymous caller can fill is an error log
 * nobody reads. `writeLimiter` caps what one signed-in account can do with
 * it.
 *
 * Severity is fixed at MEDIUM inside the service rather than taken from the
 * payload — see the note there. The platform summary alarms on unresolved
 * HIGH and CRITICAL, and an endpoint this open must not be able to decide
 * what wakes somebody up.
 */
router.post(
  '/client-errors',
  authenticate,
  writeLimiter,
  validate({
    body: z.object({
      message: z.string().trim().min(1).max(2000),
      name: z.string().trim().max(200).optional(),
      stack: z.string().trim().max(10_000).optional(),
      componentStack: z.string().trim().max(10_000).optional(),
      /** The in-app route that was open, not an API endpoint. */
      path: z.string().trim().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    // Accepted, not created: the client is telling us something and must not
    // wait on, or care about, what we did with it.
    ok(res, { accepted: Boolean(await recordClientError(req.body, req)) }),
  ),
);

router.use(authenticate, resolveTenant, requirePlatformScope);

/** Shared across the log endpoints: how far back, and whose. */
const logQuery = paginationQuery.extend({
  sinceHours: z.coerce.number().int().min(1).max(24 * 90).optional(),
  schoolId: objectId.optional(),
});

const boolish = z.enum(['true', 'false']);

/* -------------------------------------------------------------------------- */
/* Summary                                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  '/summary',
  authorize(P.PLATFORM_ANALYTICS_VIEW),
  asyncHandler(async (_req, res) => ok(res, await platform.platformSummary())),
);

/* -------------------------------------------------------------------------- */
/* Analytics (`SA-12`)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The cross-tenant view.
 *
 * `services/platformAnalyticsService.js` explains why these are a separate
 * module rather than a flag on the school reports: its functions take a
 * window and **no `ctx`**, so there is no tenant to pass them and no branch
 * inside `reportService` that could ever be reached by a school.
 *
 * Every one of them is behind `requirePlatformScope` at the top of this file
 * and `platform.analytics.view` here.
 */
const analyticsQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const analytics = [
  ['growth', (q) => analyticsService.growth(q)],
  ['operations', (q) => analyticsService.operations(q)],
  ['revenue', (q) => analyticsService.revenue(q)],
  ['health', (q) => analyticsService.health(q)],
];

for (const [name, run] of analytics) {
  router.get(
    `/analytics/${name}`,
    authorize(P.PLATFORM_ANALYTICS_VIEW),
    validate({ query: analyticsQuery }),
    asyncHandler(async (req, res) => ok(res, await run(req.query))),
  );
}

/** Ranked schools: the one query in the product that returns many tenants' rows. */
router.get(
  '/analytics/tenants',
  authorize(P.PLATFORM_ANALYTICS_VIEW),
  validate({
    query: analyticsQuery.extend({ limit: z.coerce.number().int().min(1).max(50).optional() }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await analyticsService.tenants(req.query, { limit: req.query.limit ?? 10 })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Broadcasts (`SA-13`, `SA-23`)                                              */
/* -------------------------------------------------------------------------- */

/**
 * One wording, delivered into many schools as an announcement of each
 * school's own. `services/broadcastService.js` explains the fan-out and
 * `models/PlatformBroadcast.js` explains why `Announcement.schoolId` stayed
 * required.
 *
 * `SA-23` — a direct word to one school's administrators — is this with
 * `schoolIds` holding one school and the audience set to `STAFF`. It is the
 * same mechanism rather than a second one, because a message to one school
 * and a message to forty differ only in the length of a list.
 */
const broadcastBody = z.object({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(4000),
  kind: z.enum(Object.values(ANNOUNCEMENT_KIND)).optional(),
  priority: z.enum(Object.values(NOTIFICATION_PRIORITY)).optional(),
  /* No CLASSES or BUSES: those name ids that mean nothing in the next tenant. */
  audience: z
    .array(z.enum(['EVERYONE', 'PARENTS', 'TEACHERS', 'CREW', 'STAFF']))
    .min(1)
    .max(5),
  requiresAcknowledgement: z.boolean().optional(),
  acknowledgeBy: z.coerce.date().nullable().optional(),
  targetAll: z.boolean().optional(),
  schoolIds: z.array(objectId).max(broadcasts.MAX_SCHOOLS).optional(),
});

const broadcastIdParam = z.object({ id: z.string().trim().min(3).max(40) });

router.get(
  '/broadcasts',
  authorize(P.PLATFORM_BROADCAST),
  validate({
    query: paginationQuery.extend({
      status: z.enum(Object.values(BROADCAST_STATUS)).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await broadcasts.listBroadcasts(req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

/**
 * Which schools a draft would reach **right now**.
 *
 * Declared before `/broadcasts/:id` so the literal path wins.
 */
router.post(
  '/broadcasts/targets',
  authorize(P.PLATFORM_BROADCAST),
  validate({
    body: z.object({
      targetAll: z.boolean().optional(),
      schoolIds: z.array(objectId).max(broadcasts.MAX_SCHOOLS).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await broadcasts.resolveTargets(req.body))),
);

router.get(
  '/broadcasts/:id',
  authorize(P.PLATFORM_BROADCAST),
  validate({ params: broadcastIdParam }),
  asyncHandler(async (req, res) => ok(res, await broadcasts.getBroadcast(req.params.id))),
);

router.post(
  '/broadcasts',
  writeLimiter,
  authorize(P.PLATFORM_BROADCAST),
  validate({ body: broadcastBody }),
  asyncHandler(async (req, res) =>
    created(res, await broadcasts.createBroadcast(contextFrom(req), req.body)),
  ),
);

router.patch(
  '/broadcasts/:id',
  writeLimiter,
  authorize(P.PLATFORM_BROADCAST),
  validate({ params: broadcastIdParam, body: broadcastBody.partial() }),
  asyncHandler(async (req, res) => ok(res, await broadcasts.updateBroadcast(req.params.id, req.body))),
);

router.delete(
  '/broadcasts/:id',
  writeLimiter,
  authorize(P.PLATFORM_BROADCAST),
  validate({ params: broadcastIdParam }),
  asyncHandler(async (req, res) => ok(res, await broadcasts.deleteBroadcast(req.params.id))),
);

/** The one that writes into every selected tenant. Drafts only, once. */
router.post(
  '/broadcasts/:id/send',
  writeLimiter,
  authorize(P.PLATFORM_BROADCAST),
  validate({ params: broadcastIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await broadcasts.send(contextFrom(req), req.params.id, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Schools                                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  '/schools',
  authorize(P.SCHOOL_VIEW),
  validate({
    query: paginationQuery.extend({ status: z.enum(Object.values(SCHOOL_STATUS)).optional() }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await platform.listSchools(req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

/**
 * Create a tenant and the account that will run it.
 *
 * The administrator is part of the same request because a school with nobody who
 * can sign in is not a usable tenant, and a second step is one somebody forgets.
 * The response carries that account's temporary password once.
 */
const contactSchema = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(20).optional(),
  designation: z.string().trim().max(80).optional(),
});

const addressSchema = z.object({
  line1: z.string().trim().max(200).optional(),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(16).optional(),
  country: z.string().trim().max(80).optional(),
});

const createSchoolSchema = z.object({
  name: z.string().trim().min(2, 'Required').max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/,
      'Lowercase letters, numbers and hyphens; 3 to 50 characters.',
    ),
  status: z.enum([SCHOOL_STATUS.TRIAL, SCHOOL_STATUS.ACTIVE]).optional(),
  address: addressSchema.optional(),
  primaryContact: contactSchema.optional(),
  emergencyContact: contactSchema.optional(),
  timezone: z.string().trim().max(64).optional(),
  locale: z.string().trim().max(16).optional(),

  admin: z.object({
    email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
    firstName: z.string().trim().min(1, 'Required').max(80),
    lastName: z.string().trim().max(80).optional(),
    phone: z.string().trim().max(20).optional(),
  }),

  /**
   * Put them on a package as they are created (`SA-19`, `SA-26`).
   *
   * Optional, so a school can still be created and sold to later. Supplying
   * it is the normal path, because a school that arrives on nothing is a
   * school the access gate has to leave wide open — see the note in
   * `accessService`.
   */
  package: z
    .object({
      packageId: z.string().trim().min(3).max(24),
      term: z.enum(Object.values(SUBSCRIPTION_TERM)).default(SUBSCRIPTION_TERM.ONE_YEAR),
      trial: z.boolean().optional(),
    })
    .optional(),
});

router.post(
  '/schools',
  writeLimiter,
  authorize(P.SCHOOL_CREATE),
  validate({ body: createSchoolSchema }),
  asyncHandler(async (req, res) => created(res, await platform.createSchool(req.body, { req }))),
);

/**
 * Profile, settings and feature flags. Status is not editable here — it goes
 * through `/status`, which is a separate permission and demands a reason.
 */
const updateSchoolSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  address: addressSchema.optional(),
  primaryContact: contactSchema.optional(),
  emergencyContact: contactSchema.optional(),
  timezone: z.string().trim().max(64).optional(),
  locale: z.string().trim().max(16).optional(),
  settings: z
    .object({
      requireVehicleChecklist: z.boolean().optional(),
      notifyOnStopApproach: z.boolean().optional(),
      stopApproachMinutes: z.coerce.number().int().min(1).max(30).optional(),
      notifyParentsOnDeviation: z.boolean().optional(),
      reconciliationOverrideRequiresAdmin: z.boolean().optional(),
      locationRetentionDays: z.coerce.number().int().min(1).max(365).optional(),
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
});

/**
 * The same change across several schools (`SA-14`).
 *
 * Declared **before** `/schools/:schoolId`, which is the route that would
 * otherwise take it: Express matches on shape, so `/schools/bulk-status`
 * reads as that route with `schoolId: 'bulk-status'`, fails the object-id
 * check and answers 422 — a validation error for a request that was never
 * invalid. The literal path has to be registered first.
 *
 * The same permission as the single-school version and the same reason rule:
 * suspending eleven schools without saying why is eleven times the problem,
 * not a smaller one.
 */
router.patch(
  '/schools/bulk-status',
  writeLimiter,
  authorize(P.SCHOOL_SUSPEND),
  /*
   * Spelled out rather than built from `statusSchema`, which is declared
   * further down beside the single-school route: this route has to be
   * registered before `/schools/:schoolId`, and a `const` cannot be read
   * above its own declaration.
   */
  validate({
    body: z
      .object({
        schoolIds: z.array(objectId).min(1).max(platform.MAX_BULK_SCHOOLS),
        status: z.enum(Object.values(SCHOOL_STATUS)),
        reason: z.string().trim().max(500).optional(),
      })
      .refine((d) => d.status !== SCHOOL_STATUS.SUSPENDED || Boolean(d.reason?.length), {
        message: 'A reason is required when suspending a school.',
        path: ['reason'],
      }),
  }),
  asyncHandler(async (req, res) => ok(res, await platform.bulkSetSchoolStatus(req.body, { req }))),
);

router.patch(
  '/schools/:schoolId',
  writeLimiter,
  authorize(P.SCHOOL_UPDATE),
  validate({ params: z.object({ schoolId: objectId }), body: updateSchoolSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await platform.updateSchool(req.params.schoolId, req.body, { req })),
  ),
);

router.get(
  '/schools/:schoolId',
  authorize(P.SCHOOL_VIEW),
  validate({ params: z.object({ schoolId: objectId }) }),
  asyncHandler(async (req, res) => ok(res, await platform.getSchool(req.params.schoolId))),
);

/**
 * Suspension needs a reason; reinstatement does not.
 *
 * Suspending a school is what stops its parents seeing where their children
 * are, so the record of why has to be made at the moment it is done — asking
 * for it afterwards means never getting it.
 */
const statusSchema = z
  .object({
    status: z.enum(Object.values(SCHOOL_STATUS)),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((d) => d.status !== SCHOOL_STATUS.SUSPENDED || Boolean(d.reason?.length), {
    message: 'A reason is required when suspending a school.',
    path: ['reason'],
  });

router.patch(
  '/schools/:schoolId/status',
  writeLimiter,
  authorize(P.SCHOOL_SUSPEND),
  validate({ params: z.object({ schoolId: objectId }), body: statusSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await platform.setSchoolStatus(req.params.schoolId, req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Error log                                                                  */
/* -------------------------------------------------------------------------- */

router.get(
  '/error-logs',
  authorize(P.ERROR_LOGS_VIEW),
  validate({
    query: logQuery.extend({
      severity: z.enum(Object.values(ERROR_SEVERITY)).optional(),
      category: z.enum(Object.values(ERROR_CATEGORIES)).optional(),
      resolved: boolish.optional(),
      correlationId: z.string().trim().max(64).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await platform.listErrors(req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

/** The only endpoint that serves a stack trace, and only to this permission. */
router.get(
  '/error-logs/:errorId',
  authorize(P.ERROR_LOGS_VIEW),
  validate({ params: z.object({ errorId: z.string().trim().max(40) }) }),
  asyncHandler(async (req, res) => ok(res, await platform.getError(req.params.errorId))),
);

router.post(
  '/error-logs/:errorId/resolve',
  writeLimiter,
  authorize(P.ERROR_LOGS_VIEW),
  validate({
    params: z.object({ errorId: z.string().trim().max(40) }),
    body: z.object({ note: z.string().trim().min(1, 'Say what was done.').max(2000) }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await platform.resolveError(req.params.errorId, req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Security and audit logs                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  '/security-logs',
  authorize(P.SECURITY_LOGS_VIEW),
  validate({
    query: logQuery.extend({
      event: z.enum(Object.values(SECURITY_EVENT)).optional(),
      severity: z.enum(Object.values(ERROR_SEVERITY)).optional(),
      excludeAuthorized: boolish.optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await platform.listSecurityEvents(req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.get(
  '/audit-logs',
  authorize(P.AUDIT_VIEW),
  validate({
    query: logQuery.extend({
      action: z.enum(Object.values(AUDIT_ACTION)).optional(),
      crossTenantOnly: boolish.optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await platform.listAuditEvents(req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

export default router;
