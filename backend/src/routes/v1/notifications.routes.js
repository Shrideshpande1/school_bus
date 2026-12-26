/**
 * Notification routes.
 *
 * Everything here is scoped to the signed-in user, by construction rather than
 * by a permission check: the inbox takes no user id, and marking one read is
 * filtered on `userId` as well as the notification's own id. A notification id
 * is not a capability to read somebody else's message.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, resourceId } from '../../middleware/validate.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { NOTIFICATION_CATEGORY } from '../../constants/domain.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';
import * as notificationService from '../../services/notificationService.js';

const router = Router();

/*
 * Middleware on each route, not on the router.
 *
 * This router is mounted at '/' and, to escape the `requireTenant` the other
 * root-mounted routers apply, it is mounted *before* them — a notification
 * belongs to a person, not to a school, and a system admin between schools
 * still has an inbox. A `router.use()` here would then run for every path in
 * the API rather than these four, and `resolveTenant` writes a security log
 * each time a system admin acts inside a tenant. Two rows for one request
 * would corrupt the cross-tenant audit trail.
 *
 * The same reasoning, and the same shape, as `orgChart.routes.js`.
 */
const chain = [authenticate, resolveTenant, authorize(P.NOTIFICATION_VIEW)];

/** The signed-in user's inbox. Takes no identifier by design. */
router.get(
  '/notifications',
  ...chain,
  validate({
    query: z.object({
      limit: z.coerce.number().int().positive().max(200).default(50),
      unreadOnly: z.enum(['true', 'false']).optional(),
      category: z.enum(Object.values(NOTIFICATION_CATEGORY)).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const [items, unread, byCategory] = await Promise.all([
      notificationService.listFor(req.user.id, {
        limit: req.query.limit,
        unreadOnly: req.query.unreadOnly === 'true',
        category: req.query.category,
      }),
      notificationService.unreadCount(req.user.id),
      notificationService.unreadByCategory(req.user.id),
    ]);

    return ok(res, { items, unread, byCategory });
  }),
);

/** Just the badge. Polled, so it stays cheap. */
router.get(
  '/notifications/unread-count',
  ...chain,
  asyncHandler(async (req, res) => ok(res, { unread: await notificationService.unreadCount(req.user.id) })),
);

router.post(
  '/notifications/read-all',
  ...chain,
  asyncHandler(async (req, res) => {
    const result = await notificationService.markAllRead(req.user.id);
    return ok(res, { marked: result.modifiedCount ?? 0 });
  }),
);

router.post(
  '/notifications/:id/read',
  ...chain,
  validate({ params: z.object({ id: resourceId }) }),
  asyncHandler(async (req, res) => {
    // Scoped to the owner: already-read or someone else's resolves to 0.
    const result = await notificationService.markRead(req.user.id, req.params.id);
    return ok(res, { marked: result.modifiedCount ?? 0 });
  }),
);

export default router;
