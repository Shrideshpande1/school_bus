/**
 * Web push subscription routes (`PL-11`, `PA-07`).
 *
 * Scoped to the signed-in user by construction, exactly like the inbox beside
 * them in `notifications.routes.js`: nothing here takes a user id, and removing
 * a subscription is filtered on `userId` as well as the endpoint. A push
 * endpoint is a bearer capability to interrupt somebody's phone, so holding one
 * must not be enough to attach it to, or detach it from, another account.
 *
 * Gated on `notification.view` rather than a permission of its own. Push is a
 * second copy of the inbox; anyone entitled to read their notifications is
 * entitled to ask for them on their lock screen, and a separate permission
 * would be one more thing for a school to forget to grant.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';
import * as pushService from '../../services/pushService.js';

const router = Router();

/*
 * Middleware per route, not on the router, and for the reason spelled out in
 * `notifications.routes.js`: this router is mounted at '/' ahead of the
 * tenant-scoped ones, and a `router.use()` would then run for every path in the
 * API rather than these four — writing a second cross-tenant security log per
 * request for a system admin and corrupting that audit trail.
 */
const chain = [authenticate, resolveTenant, authorize(P.NOTIFICATION_VIEW)];

/**
 * The VAPID public key, or null where push is not configured.
 *
 * The client asks before it offers the feature at all, so a deployment with no
 * keys shows no "turn on notifications" control — the same thing the Google
 * sign-in button does when `GOOGLE_CLIENT_ID` is unset. Offering a switch that
 * silently achieves nothing is worse than not offering one.
 */
router.get(
  '/push/key',
  ...chain,
  asyncHandler((_req, res) =>
    ok(res, { enabled: pushService.enabled(), publicKey: pushService.publicKey() }),
  ),
);

/**
 * A browser's subscription, as the Push API handed it to the page.
 *
 * `endpoint` is checked as an absolute URL rather than matched against a list
 * of known push services. There are at least four in production — Google's,
 * Mozilla's, Microsoft's, Apple's — each with several hostnames, and a
 * hard-coded list would mean a browser that moved its endpoint quietly stopped
 * working for everybody on it. The value is only ever used as a destination for
 * an encrypted payload we already hold the keys for, so the URL shape is the
 * part worth asserting.
 */
const subscriptionSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(1).max(255),
    auth: z.string().trim().min(1).max(255),
  }),
  userAgent: z.string().trim().max(400).optional(),
  deviceId: z.string().trim().max(128).optional(),
});

router.post(
  '/push/subscriptions',
  ...chain,
  validate({ body: subscriptionSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await pushService.subscribe(contextFrom(req), req.body, { req })),
  ),
);

/** This person's installations, for reviewing them. Never the keys. */
router.get(
  '/push/subscriptions',
  ...chain,
  asyncHandler(async (req, res) => ok(res, await pushService.listFor(req.user.id))),
);

/**
 * Forget a subscription.
 *
 * A POST rather than `DELETE /push/subscriptions/:endpoint`, because the thing
 * being deleted is a 2KB URL with its own query string — it does not fit a path
 * segment, and putting it in one would leave a capability to notify someone's
 * phone in every access log between here and the client. A DELETE with a body
 * would avoid that too, but bodies on DELETE are stripped by enough proxies
 * that it is not worth the elegance.
 */
router.post(
  '/push/unsubscribe',
  ...chain,
  validate({ body: z.object({ endpoint: z.string().trim().url().max(2048) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await pushService.unsubscribe(req.user.id, req.body.endpoint)),
  ),
);

export default router;
