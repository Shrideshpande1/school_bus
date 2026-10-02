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
import { ok, page } from '../../utils/response.js';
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
