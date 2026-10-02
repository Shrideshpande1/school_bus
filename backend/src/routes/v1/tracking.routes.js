/**
 * Tracking routes.
 *
 * Ingest is a plain HTTP POST rather than a socket message, deliberately. A
 * position report needs an authenticated principal, a validated body and a
 * rate limit keyed on the device, and HTTP gives all three for free. Sockets
 * here are for delivery outward, never for changing state.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId, resourceId, latitude, longitude } from '../../middleware/validate.js';
import { trackingLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';

import * as trackingService from '../../services/trackingService.js';
import * as locationService from '../../services/locationService.js';
import * as deviceService from '../../services/deviceService.js';
import { realtime } from '../../sockets/index.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/**
 * A position report.
 *
 * `occurredAt` is optional and advisory: the server records its own receipt
 * time alongside it, because a device clock can be wrong by hours.
 */
const fixSchema = z.object({
  tripId: objectId,
  deviceId: z.string().trim().min(8).max(128),
  lat: latitude,
  lng: longitude,
  speed: z.coerce.number().min(0).max(200).nullable().optional(),
  heading: z.coerce.number().min(-360).max(360).nullable().optional(),
  accuracy: z.coerce.number().min(0).max(100_000).nullable().optional(),
  occurredAt: z.coerce.date().optional(),
});

router.post(
  '/tracking/ping',
  trackingLimiter,
  authorize(P.TRACKING_PUBLISH),
  validate({ body: fixSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await trackingService.ingest(contextFrom(req), req.body, { req, realtime })),
  ),
);

/**
 * Live positions.
 *
 * Scoped to what the caller may see, inside the service. `live_location.view`
 * is held by parents as well as staff — they need it for their own child's bus
 * — so gating on the permission alone would hand every parent the whole fleet.
 */
router.get(
  '/tracking/fleet',
  authorize(P.LIVE_LOCATION_VIEW),
  asyncHandler(async (req, res) =>
    ok(res, await trackingService.fleetPositions(contextFrom(req), { principal: req.user })),
  ),
);

/** Devices that have gone quiet — the operational view of "why is bus 3 dark". */
router.get(
  '/tracking/devices/offline',
  authorize(P.DEVICE_VIEW),
  asyncHandler(async (req, res) => ok(res, await deviceService.offlineDevices(contextFrom(req)))),
);

/** The path a bus actually took, for replaying a completed trip. */
router.get(
  '/tracking/trips/:tripId/path',
  authorize(P.LIVE_LOCATION_VIEW),
  validate({ params: z.object({ tripId: resourceId }) }),
  asyncHandler(async (req, res) => {
    const points = await locationService.tripPath(contextFrom(req), req.params.tripId);

    return ok(res, {
      // Human-ordered at the boundary; GeoJSON order is internal.
      points: points.map((p) => ({
        lat: p.location.coordinates[1],
        lng: p.location.coordinates[0],
        speed: p.speed,
        accuracy: p.accuracy,
        at: p.recordedAt,
      })),
      distanceKm: locationService.pathDistanceKm(points),
    });
  }),
);

export default router;
