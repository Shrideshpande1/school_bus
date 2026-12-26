/**
 * Vehicle incidents (`SC-15`, `DR-06`, `TM-08`) — `WORKFLOWS.md §3`.
 *
 * `incident.view`, `.create`, `.update` and `.resolve` have been in
 * `constants/permissions.js` and in four role bundles since M1, and no route
 * referenced any of them. They were the clearest entry on the roadmap's list
 * of "permissions that enforce nothing": a permission nobody checks is not a
 * permission, it is a string.
 *
 * The split across roles was already designed and is simply honoured here:
 *
 *   `incident.create`   crew, contractor, office — anybody standing next to
 *                       the bus can say what happened.
 *   `incident.view`     office and contractor, the latter narrowed to their
 *                       own vehicles by `scopeService`.
 *   `incident.update`   office only. The crew report; they do not triage.
 *   `incident.resolve`  office only, and not the contractor either: signing
 *                       off an incident on your own vehicle is the same
 *                       self-certification `route_deviation.resolve` exists
 *                       to prevent.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { INCIDENT_STATUS, INCIDENT_TYPE } from '../../constants/domain.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import * as incidents from '../../services/incidentService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/** Addressed by `publicId` in URLs, like every other resource (ADR-017). */
const idParam = z.object({ id: z.string().trim().min(3).max(24) });

/* Reading ------------------------------------------------------------------ */

router.get(
  '/incidents',
  authorize(P.INCIDENT_VIEW),
  validate({
    query: z.object({
      status: z.enum(Object.values(INCIDENT_STATUS)).optional(),
      busId: objectId.optional(),
      open: z.coerce.boolean().optional(),
      limit: z.coerce.number().int().positive().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await incidents.list(contextFrom(req), req.query))),
);

router.get(
  '/incidents/:id',
  authorize(P.INCIDENT_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.get(contextFrom(req), req.params.id)),
  ),
);

/* Reporting one (`DR-06`) -------------------------------------------------- */

/**
 * Note what the crew do **not** send: a status, a reporter, or a manifest.
 * The status is always `OPEN`, the reporter is the authenticated principal,
 * and who was aboard is read from the trip and frozen server-side — a crew
 * member on a hard shoulder is not going to enumerate thirty children, and a
 * client that could would be a client that could get it wrong.
 */
router.post(
  '/incidents',
  writeLimiter,
  authorize(P.INCIDENT_CREATE),
  validate({
    body: z.object({
      type: z.enum(Object.values(INCIDENT_TYPE)),
      description: z.string().trim().min(3).max(2000),
      busId: objectId,
      tripId: objectId.optional(),
      vehicleOutOfService: z.boolean().optional(),
      location: z
        .object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) })
        .optional(),
      locationAccuracy: z.coerce.number().min(0).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await incidents.report(contextFrom(req), req.body, { req })),
  ),
);

/** The open ones on a trip, for the crew screen that reported them. */
router.get(
  '/trips/:tripId/incidents',
  authorize(P.INCIDENT_CREATE),
  validate({ params: z.object({ tripId: objectId }) }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.forTrip(contextFrom(req), req.params.tripId)),
  ),
);

/* Handling it -------------------------------------------------------------- */

router.patch(
  '/incidents/:id/status',
  writeLimiter,
  authorize(P.INCIDENT_UPDATE),
  validate({
    params: idParam,
    body: z.object({
      status: z.enum(Object.values(INCIDENT_STATUS)),
      note: z.string().trim().max(2000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.setStatus(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

router.post(
  '/incidents/:id/notes',
  writeLimiter,
  authorize(P.INCIDENT_UPDATE),
  validate({ params: idParam, body: z.object({ note: z.string().trim().min(1).max(2000) }) }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.addNote(contextFrom(req), req.params.id, req.body.note, { req })),
  ),
);

/**
 * Resolve it. A note is required, like a route deviation's sign-off.
 *
 * `returnToService` is separate and defaults to off: an incident can be
 * resolved administratively while the bus is still in the workshop, and a
 * resolution that quietly re-enlists a broken vehicle is how a trip gets
 * scheduled onto it the next morning.
 */
router.post(
  '/incidents/:id/resolve',
  writeLimiter,
  authorize(P.INCIDENT_RESOLVE),
  validate({
    params: idParam,
    body: z.object({
      note: z.string().trim().min(1, 'Say what was done.').max(2000),
      returnToService: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.resolve(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/**
 * Send another bus — `WORKFLOWS.md §3` steps 4 and 5.
 *
 * `incident.update` rather than `assignment.create`: the decision being made
 * is "how do we handle this incident", and the transfer underneath it is
 * `transportAssignmentService`'s, which keeps the rule that a temporary
 * reassignment never touches a student's permanent one.
 */
router.post(
  '/incidents/:id/replacement',
  writeLimiter,
  authorize(P.INCIDENT_UPDATE),
  validate({
    params: idParam,
    body: z.object({
      toBusId: objectId,
      until: z.coerce.date().optional(),
      reason: z.string().trim().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await incidents.sendReplacement(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

export default router;
