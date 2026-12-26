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
import {
  validate,
  objectId,
  resourceId,
  latitude,
  longitude,
  clientEventId,
} from '../../middleware/validate.js';
import { trackingLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';

import * as trackingService from '../../services/trackingService.js';
import * as deviceService from '../../services/deviceService.js';
import { realtime } from '../../sockets/index.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/**
 * A position report.
 *
 * `occurredAt` is optional and advisory: the server records its own receipt
 * time alongside it, because a device clock can be wrong by hours.
 *
 * `clientEventId` is optional too, but for a different reason. `CLAUDE.md`
 * requires idempotency on mobile event submission and this endpoint had none,
 * so a retried POST re-ran the whole fan-out and could re-broadcast an older
 * position behind a newer one. It stays optional because the field is new and
 * the simulator, the browser drivers and any crew phone running yesterday's
 * bundle all post without it — making it required would have taken every one of
 * those buses off the map to fix a duplicate. A fix that carries one is
 * deduplicated; a fix that does not behaves exactly as it always has.
 */
const fixSchema = z.object({
  tripId: objectId,
  deviceId: z.string().trim().min(8).max(128),
  clientEventId: clientEventId.optional(),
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
 * Enrol the crew's own phone against the bus running their trip.
 *
 * Gated on `tracking.publish` rather than `device.register`: the rule is "the
 * phone you report from, for the trip you are on", which is the permission the
 * crew already hold. `device.register` is the administrator's version — any
 * device, any bus — and giving it to a driver to solve this would hand them the
 * whole fleet. The service re-derives the bus from the trip and refuses anyone
 * who is not its recorded crew, so nothing here is taken on trust.
 */
const enrolSchema = z.object({
  tripId: objectId,
  deviceId: z.string().trim().min(8).max(128),
  label: z.string().trim().max(120).optional(),
  platform: z.string().trim().max(60).optional(),
  appVersion: z.string().trim().max(40).optional(),
});

router.post(
  '/tracking/device',
  authorize(P.TRACKING_PUBLISH),
  validate({ body: enrolSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await deviceService.enrolForTrip(contextFrom(req), req.body, { req })),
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
    /*
     * Through the service, which asks the same "which buses may this person
     * see" question the live map asks. The permission alone is not enough — a
     * parent holds `live_location.view`, and holding it for their own child's
     * bus is not holding it for every bus in the school.
     */
    const { points, distanceKm } = await trackingService.tripPathFor(
      contextFrom(req),
      req.params.tripId,
      { principal: req.user },
    );

    return ok(res, {
      // Human-ordered at the boundary; GeoJSON order is internal.
      points: points.map((p) => ({
        lat: p.location.coordinates[1],
        lng: p.location.coordinates[0],
        speed: p.speed,
        accuracy: p.accuracy,
        at: p.recordedAt,
      })),
      distanceKm,
    });
  }),
);

export default router;
