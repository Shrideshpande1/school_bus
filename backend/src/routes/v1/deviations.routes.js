/**
 * Route deviations.
 *
 * `RouteDeviationEvent` was written by `geofenceService` from M5 and read by
 * nothing but a dashboard count — the model had no route at all, so
 * `docs/WORKFLOWS.md §4` stopped after detection. These are steps 4 and 6.
 *
 * The split of permissions is the point: `route_deviation.create` is the
 * crew's — *why* the bus left its route — and `route_deviation.resolve` is the
 * office's. A crew that could close its own deviation would make the record
 * self-certifying, and a bus off route with children aboard is exactly the
 * event somebody else should sign off.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import { validate, objectId, paginationQuery } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { DEVIATION_REASON, DEVIATION_STATUS } from '../../constants/domain.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, page } from '../../utils/response.js';
import * as deviations from '../../services/deviationService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const idParam = z.object({ id: objectId });

router.get(
  '/route-deviations',
  authorize(P.ROUTE_DEVIATION_VIEW),
  validate({
    query: paginationQuery.extend({
      status: z.enum(Object.values(DEVIATION_STATUS)).optional(),
      open: z.enum(['true', 'false']).optional(),
      tripId: objectId.optional(),
      busId: objectId.optional(),
      sinceHours: z.coerce.number().int().min(1).max(24 * 90).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await deviations.listDeviations(
      contextFrom(req),
      req.query,
    );
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.get(
  '/route-deviations/:id',
  authorize(P.ROUTE_DEVIATION_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await deviations.getDeviation(contextFrom(req), req.params.id)),
  ),
);

/**
 * The crew's one-tap reason.
 *
 * `DEVIATION_REASON` has been defined since M5 and used by nothing. Giving a
 * reason moves the event to AUTHORIZED — explained, and still waiting for the
 * office to agree.
 */
router.post(
  '/route-deviations/:id/reason',
  writeLimiter,
  authorize(P.ROUTE_DEVIATION_CREATE),
  validate({
    params: idParam,
    body: z.object({
      reason: z.enum(Object.values(DEVIATION_REASON)),
      note: z.string().trim().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await deviations.explainDeviation(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/** The office's sign-off. A note is required — see the service. */
router.post(
  '/route-deviations/:id/resolve',
  writeLimiter,
  authorize(P.ROUTE_DEVIATION_RESOLVE),
  validate({
    params: idParam,
    body: z.object({ note: z.string().trim().min(1, 'Say how it was dealt with.').max(500) }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await deviations.resolveDeviation(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/** What the crew screen reads: open deviations on the trip they are running. */
router.get(
  '/trips/:tripId/route-deviations',
  authorizeAny(P.ROUTE_DEVIATION_VIEW, P.ROUTE_DEVIATION_CREATE),
  validate({ params: z.object({ tripId: objectId }) }),
  asyncHandler(async (req, res) =>
    ok(res, await deviations.deviationsForTrip(contextFrom(req), req.params.tripId)),
  ),
);

export default router;
