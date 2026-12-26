/**
 * Queries and complaints (`WORKFLOWS.md §8`).
 *
 * One router for three audiences, because they are one collection and the
 * narrowing is a relationship rather than a URL. A parent, a teacher and the
 * office all call `GET /complaints` and are answered with their own — see
 * `complaintService.scopeFor`.
 *
 * The permission split is where the roles differ:
 *
 *   `complaint.create`  a parent raises one
 *   `complaint.view`    everybody, narrowed by relationship
 *   `complaint.respond` staff reply, and add internal notes
 *   `complaint.manage`  assign, move the status, re-file the category
 *
 * There is no DELETE. A safety complaint is a retained record (`CLAUDE.md`,
 * `SC-30`) and the model refuses to be deleted; offering a route that can only
 * ever fail would be worse than not offering one.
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
import {
  COMPLAINT_KIND,
  COMPLAINT_CATEGORY,
  COMPLAINT_RECIPIENT,
  INCIDENT_STATUS,
} from '../../constants/domain.js';
import * as complaints from '../../services/complaintService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const idParam = z.object({ id: z.string().trim().min(3).max(24) });

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/** Declared before `/complaints/:id` so the literal path wins. */
router.get(
  '/complaints/summary',
  authorize(P.COMPLAINT_VIEW),
  asyncHandler(async (req, res) => ok(res, await complaints.summary(contextFrom(req)))),
);

router.get(
  '/complaints',
  authorize(P.COMPLAINT_VIEW),
  validate({
    query: z.object({
      status: z.enum(Object.values(INCIDENT_STATUS)).optional(),
      category: z.enum(Object.values(COMPLAINT_CATEGORY)).optional(),
      /** Only the ones handed to me. */
      mine: z.coerce.boolean().optional(),
      overdue: z.coerce.boolean().optional(),
      limit: z.coerce.number().int().positive().max(200).default(50),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await complaints.list(contextFrom(req), req.query))),
);

router.get(
  '/complaints/:id',
  authorize(P.COMPLAINT_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await complaints.getOne(contextFrom(req), req.params.id)),
  ),
);

/* -------------------------------------------------------------------------- */
/* Raising one                                                                */
/* -------------------------------------------------------------------------- */

router.post(
  '/complaints',
  writeLimiter,
  authorize(P.COMPLAINT_CREATE),
  validate({
    body: z.object({
      kind: z.enum(Object.values(COMPLAINT_KIND)).default(COMPLAINT_KIND.QUERY),
      category: z.enum(Object.values(COMPLAINT_CATEGORY)).default(COMPLAINT_CATEGORY.OTHER),
      recipientType: z
        .enum(Object.values(COMPLAINT_RECIPIENT))
        .default(COMPLAINT_RECIPIENT.OFFICE),
      subject: z.string().trim().min(1).max(160),
      body: z.string().trim().min(1).max(4000),
      studentId: objectId.nullable().optional(),
      /*
       * The parent's evidence, by public id. The service checks it was sent
       * to them, so this cannot be used to discover that a notification
       * exists.
       */
      notificationPublicId: z.string().trim().max(32).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await complaints.raise(contextFrom(req), req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Working one                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Reply.
 *
 * Gated on `complaint.view` rather than `complaint.respond`, because a parent
 * replying on their own thread is not exercising a staff permission — the
 * service refuses an internal note from anybody who is not staff, and the
 * scope refuses a thread that is not theirs.
 */
router.post(
  '/complaints/:id/reply',
  writeLimiter,
  authorize(P.COMPLAINT_VIEW),
  validate({
    params: idParam,
    body: z.object({
      body: z.string().trim().min(1).max(4000),
      isInternal: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await complaints.reply(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

router.post(
  '/complaints/:id/assign',
  writeLimiter,
  authorize(P.COMPLAINT_MANAGE),
  validate({ params: idParam, body: z.object({ userId: objectId }) }),
  asyncHandler(async (req, res) =>
    ok(res, await complaints.assign(contextFrom(req), req.params.id, req.body.userId, { req })),
  ),
);

router.post(
  '/complaints/:id/status',
  writeLimiter,
  authorize(P.COMPLAINT_MANAGE),
  validate({
    params: idParam,
    body: z.object({
      status: z.enum(Object.values(INCIDENT_STATUS)),
      resolutionNote: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await complaints.setStatus(
        contextFrom(req),
        req.params.id,
        req.body.status,
        { resolutionNote: req.body.resolutionNote },
        { req },
      ),
    ),
  ),
);

router.post(
  '/complaints/:id/category',
  writeLimiter,
  authorize(P.COMPLAINT_MANAGE),
  validate({
    params: idParam,
    body: z.object({ category: z.enum(Object.values(COMPLAINT_CATEGORY)) }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await complaints.recategorise(contextFrom(req), req.params.id, req.body.category, { req }),
    ),
  ),
);

export default router;
