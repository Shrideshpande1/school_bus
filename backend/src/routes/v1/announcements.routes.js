/**
 * Announcement routes.
 *
 * Two surfaces, and the split matters:
 *
 *   `/announcements`       the office's — write, publish, see who has read it
 *   `/me/announcements`    a recipient's own, driven from their receipts
 *
 * A recipient never reads the first set. They hold `announcement.view`, which
 * gates both, so the separation is in the data rather than the permission:
 * `/me/announcements` joins through `announcementReceipts`, and a person with
 * no receipt for an announcement has no row joining them to it.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId, paginationQuery } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import {
  ANNOUNCEMENT_STATUS,
  ANNOUNCEMENT_KIND,
  ANNOUNCEMENT_AUDIENCE,
  NOTIFICATION_PRIORITY,
} from '../../constants/domain.js';
import * as announcementService from '../../services/announcementService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const audienceSchema = z.object({
  groups: z.array(z.enum(Object.values(ANNOUNCEMENT_AUDIENCE))).max(6).default([]),
  classIds: z.array(objectId).max(100).default([]),
  busIds: z.array(objectId).max(100).default([]),
});

const announcementBody = z.object({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(4000),
  kind: z.enum(Object.values(ANNOUNCEMENT_KIND)).optional(),
  priority: z.enum(Object.values(NOTIFICATION_PRIORITY)).optional(),
  audience: audienceSchema,
  requiresAcknowledgement: z.boolean().optional(),
  acknowledgeBy: z.coerce.date().nullable().optional(),
  eventOn: z.coerce.date().nullable().optional(),
});

/** Public ids, not ObjectIds, in URLs (ADR-017). */
const idParam = z.object({ id: z.string().trim().min(3).max(24) });

/* -------------------------------------------------------------------------- */
/* A recipient's own                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Declared before `/announcements/:id` so the literal path wins, and taking no
 * identifier at all — a parent cannot ask for somebody else's list because
 * there is nowhere to name one.
 */
router.get(
  '/me/announcements',
  authorize(P.ANNOUNCEMENT_VIEW),
  validate({ query: z.object({ limit: z.coerce.number().int().positive().max(200).default(50) }) }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await announcementService.myAnnouncements(contextFrom(req), req.user.id, {
        limit: req.query.limit,
      }),
    ),
  ),
);

router.post(
  '/me/announcements/:id/acknowledge',
  writeLimiter,
  authorize(P.ANNOUNCEMENT_ACKNOWLEDGE),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await announcementService.acknowledge(contextFrom(req), req.params.id, req.user.id, { req })),
  ),
);

router.post(
  '/me/announcements/:id/read',
  authorize(P.ANNOUNCEMENT_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await announcementService.markReceiptRead(req.params.id, req.tenant.schoolId, req.user.id),
    ),
  ),
);

/* -------------------------------------------------------------------------- */
/* The office's                                                               */
/* -------------------------------------------------------------------------- */

/**
 * "This will reach 214 people, and here is what that is made of."
 *
 * A POST because the audience is a structure, not a query string, and because
 * it resolves the parent-child graph — not something to invite from a GET that
 * might be cached or logged with its parameters.
 */
router.post(
  '/announcements/audience/preview',
  authorize(P.ANNOUNCEMENT_CREATE),
  validate({ body: z.object({ audience: audienceSchema }) }),
  asyncHandler(async (req, res) =>
    ok(res, await announcementService.previewAudience(contextFrom(req), req.body.audience)),
  ),
);

router.get(
  '/announcements',
  authorize(P.ANNOUNCEMENT_CREATE),
  validate({
    query: paginationQuery.extend({
      status: z.enum(Object.values(ANNOUNCEMENT_STATUS)).optional(),
      kind: z.enum(Object.values(ANNOUNCEMENT_KIND)).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await announcementService.listAnnouncements(
      contextFrom(req),
      req.query,
    );
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.get(
  '/announcements/:id',
  authorize(P.ANNOUNCEMENT_CREATE),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await announcementService.getAnnouncement(contextFrom(req), req.params.id)),
  ),
);

router.post(
  '/announcements',
  writeLimiter,
  authorize(P.ANNOUNCEMENT_CREATE),
  validate({ body: announcementBody }),
  asyncHandler(async (req, res) =>
    created(res, await announcementService.createAnnouncement(contextFrom(req), req.body, { req })),
  ),
);

router.patch(
  '/announcements/:id',
  writeLimiter,
  authorize(P.ANNOUNCEMENT_UPDATE),
  validate({ params: idParam, body: announcementBody.partial() }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await announcementService.updateAnnouncement(contextFrom(req), req.params.id, req.body, { req }),
    ),
  ),
);

/**
 * Publishing is its own verb, not a status field on PATCH.
 *
 * It is the irreversible part — it writes a receipt for every recipient and
 * puts the message in their inbox — and it needs its own permission. A field
 * on an update would let anyone who may fix a typo also send to 300 families.
 */
router.post(
  '/announcements/:id/publish',
  writeLimiter,
  authorize(P.ANNOUNCEMENT_PUBLISH),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await announcementService.publishAnnouncement(contextFrom(req), req.params.id, { req })),
  ),
);

router.post(
  '/announcements/:id/archive',
  writeLimiter,
  authorize(P.ANNOUNCEMENT_UPDATE),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await announcementService.archiveAnnouncement(contextFrom(req), req.params.id, { req })),
  ),
);

export default router;
