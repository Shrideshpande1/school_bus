/**
 * Platform routes — the system-admin plane.
 *
 * Every route here reads across tenants, so every route carries
 * `requirePlatformScope` on top of its own permission. `requireTenant` is
 * deliberately absent: these endpoints are the ones that are meaningful
 * *without* a school, which is the opposite of the rest of the API.
 *
 * `resolveTenant` still runs, so a platform operator who sends `x-school-id`
 * gets that cross-tenant access audited like anywhere else.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requirePlatformScope } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId, paginationQuery } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { SCHOOL_STATUS, SECURITY_EVENT, AUDIT_ACTION } from '../../constants/domain.js';
import { ERROR_SEVERITY, ERROR_CATEGORIES } from '../../constants/errorCodes.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import * as platform from '../../services/platformService.js';

const router = Router();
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
