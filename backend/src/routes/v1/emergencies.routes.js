/**
 * Emergency routes.
 *
 * `POST /emergencies` is the one write in this API with no rate limiter on it.
 * Everything else is throttled; an emergency is not, because the failure mode
 * of a rate limit here is a crew member unable to raise an alarm, and the
 * failure mode of no rate limit is a few duplicate records.
 *
 * Raising needs only `emergency.create`, which drivers and caretakers hold.
 * Resolving needs `emergency.resolve`, which they do not — closing an emergency
 * is a decision for the school office.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, resourceId, coordinates } from '../../middleware/validate.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { EMERGENCY_TYPE, INCIDENT_STATUS } from '../../constants/domain.js';
import * as emergencyService from '../../services/emergencyService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const idParam = z.object({ id: resourceId });

/**
 * Raise one.
 *
 * `description` is optional by design: a crew member under pressure should not
 * be made to type, and a blank description with an accurate type and location
 * is worth far more than a delayed one.
 */
router.post(
  '/emergencies',
  authorize(P.EMERGENCY_CREATE),
  validate({
    body: z.object({
      type: z.enum(Object.values(EMERGENCY_TYPE)),
      location: coordinates,
      locationAccuracy: z.coerce.number().min(0).max(100_000).optional(),
      tripId: z.string().optional(),
      description: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await emergencyService.raiseEmergency(contextFrom(req), req.body, { req })),
  ),
);

router.get(
  '/emergencies',
  authorize(P.EMERGENCY_VIEW),
  validate({
    query: z.object({
      status: z.enum(Object.values(INCIDENT_STATUS)).optional(),
      limit: z.coerce.number().int().positive().max(200).default(50),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await emergencyService.listEmergencies(contextFrom(req), req.query)),
  ),
);

/** Declared before `/:id` so the literal path is not read as an identifier. */
router.get(
  '/emergencies/open',
  authorize(P.EMERGENCY_VIEW),
  asyncHandler(async (req, res) => ok(res, await emergencyService.openEmergencies(contextFrom(req)))),
);

router.get(
  '/emergencies/:id',
  authorize(P.EMERGENCY_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await emergencyService.getEmergency(contextFrom(req), req.params.id)),
  ),
);

router.post(
  '/emergencies/:id/acknowledge',
  authorize(P.EMERGENCY_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await emergencyService.acknowledge(contextFrom(req), req.params.id, { req })),
  ),
);

router.post(
  '/emergencies/:id/updates',
  authorize(P.EMERGENCY_VIEW),
  validate({ params: idParam, body: z.object({ note: z.string().trim().min(1).max(1000) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await emergencyService.addUpdate(contextFrom(req), req.params.id, req.body.note, { req })),
  ),
);

/** A note is required: see the service. Crews cannot do this. */
router.post(
  '/emergencies/:id/resolve',
  authorize(P.EMERGENCY_RESOLVE),
  validate({ params: idParam, body: z.object({ note: z.string().trim().min(1).max(2000) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await emergencyService.resolveEmergency(contextFrom(req), req.params.id, { note: req.body.note, req })),
  ),
);

export default router;
