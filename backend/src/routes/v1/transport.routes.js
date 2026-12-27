/**
 * Transport routes — routes, stops and student assignments.
 *
 * Stops are nested under their route (`/routes/:routeId/stops`) because a stop
 * has no meaning without one, and nesting makes the ownership check part of the
 * path rather than something a handler has to remember.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import {
  validate,
  objectId,
  paginationQuery,
  latitude,
  longitude,
} from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import { ASSIGNMENT_KIND } from '../../constants/domain.js';

import * as routeService from '../../services/routeService.js';
import * as assignmentService from '../../services/transportAssignmentService.js';
import * as placeService from '../../services/placeService.js';

import {
  idParam,
  routeIdParam,
  stopIdParam,
  routeCreateSchema,
  routeUpdateSchema,
  stopCreateSchema,
  stopUpdateSchema,
  reorderStopsSchema,
} from '../../validators/fleetValidators.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/* -------------------------------------------------------------------------- */
/* Routes                                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  '/routes',
  authorize(P.ROUTE_VIEW),
  // `z.enum`, not `z.coerce.boolean()`: coercion reads any non-empty string as
  // true, so `?isActive=false` asked for inactive routes and was handed active
  // ones. `validate` replaces `req.query` with what it parsed, so the service
  // never saw the original.
  validate({
    query: paginationQuery.extend({
      isActive: z.enum(['true', 'false']).optional(),
      area: z.string().max(120).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await routeService.listRoutes(contextFrom(req), req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.get(
  '/routes/:id',
  authorize(P.ROUTE_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await routeService.getRoute(contextFrom(req), req.params.id))),
);

router.post(
  '/routes',
  writeLimiter,
  authorize(P.ROUTE_CREATE),
  validate({ body: routeCreateSchema }),
  asyncHandler(async (req, res) =>
    created(res, await routeService.createRoute(contextFrom(req), req.body, { req })),
  ),
);

router.patch(
  '/routes/:id',
  writeLimiter,
  authorize(P.ROUTE_UPDATE),
  validate({ params: idParam, body: routeUpdateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await routeService.updateRoute(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Stops                                                                      */
/* -------------------------------------------------------------------------- */

router.get(
  '/routes/:routeId/stops',
  authorize(P.STOP_VIEW),
  validate({ params: routeIdParam }),
  asyncHandler(async (req, res) => ok(res, await routeService.listStops(contextFrom(req), req.params.routeId))),
);

router.post(
  '/routes/:routeId/stops',
  writeLimiter,
  authorize(P.STOP_CREATE),
  validate({ params: routeIdParam, body: stopCreateSchema }),
  asyncHandler(async (req, res) =>
    created(res, await routeService.addStop(contextFrom(req), req.params.routeId, req.body, { req })),
  ),
);

/**
 * Put the campus on this route, as the end its runs begin and finish at.
 *
 * One call and no form: the name, the point and the position are all already
 * known. Idempotent — a route that already has a school stop has it moved
 * back onto the campus rather than gaining a second one.
 */
router.post(
  '/routes/:routeId/school-stop',
  writeLimiter,
  authorize(P.STOP_CREATE),
  validate({ params: routeIdParam }),
  asyncHandler(async (req, res) =>
    created(res, await routeService.ensureSchoolStop(contextFrom(req), req.params.routeId, { req })),
  ),
);

/**
 * The stops nearest a point, nearest first.
 *
 * Takes a plain lat/lng so it can answer for an address being typed into a
 * form, before anything has been saved. Declared before `/stops/:stopId` for
 * the same reason as the reorder path below.
 */
router.get(
  '/stops/nearest',
  authorize(P.STOP_VIEW),
  validate({
    query: z.object({
      lat: latitude,
      lng: longitude,
      routeId: objectId.optional(),
      limit: z.coerce.number().int().min(1).max(20).default(5),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await placeService.nearestStops(contextFrom(req), req.query))),
);

/**
 * Reordering takes the full ordered list, not a delta. Declared before
 * `/stops/:stopId` so the literal path is not captured by the parameter.
 */
router.put(
  '/routes/:routeId/stops/order',
  writeLimiter,
  authorize(P.STOP_UPDATE),
  validate({ params: routeIdParam, body: reorderStopsSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await routeService.reorderStops(contextFrom(req), req.params.routeId, req.body.stopIds, { req })),
  ),
);

router.patch(
  '/stops/:stopId',
  writeLimiter,
  authorize(P.STOP_UPDATE),
  validate({ params: stopIdParam, body: stopUpdateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await routeService.updateStop(contextFrom(req), req.params.stopId, req.body, { req })),
  ),
);

router.delete(
  '/stops/:stopId',
  writeLimiter,
  authorize(P.STOP_UPDATE),
  validate({ params: stopIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await routeService.removeStop(contextFrom(req), req.params.stopId, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Transport assignments                                                      */
/* -------------------------------------------------------------------------- */

const assignSchema = z.object({
  studentId: objectId,
  busId: objectId,
  routeId: objectId,
  pickupStopId: objectId,
  dropStopId: objectId,
  effectiveFrom: z.coerce.date().optional(),
  morningTrip: z.boolean().default(true),
  afternoonTrip: z.boolean().default(true),
  kind: z.enum(Object.values(ASSIGNMENT_KIND)).default(ASSIGNMENT_KIND.PERMANENT),
  notes: z.string().max(1000).optional(),
  /** Putting a child on a full bus is deliberate, audited and never the default. */
  allowOverCapacity: z.boolean().default(false),
});

const endAssignmentSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  effectiveTo: z.coerce.date().optional(),
});

const transferSchema = z.object({
  fromBusId: objectId,
  toBusId: objectId,
  until: z.coerce.date().optional(),
  incidentId: objectId.optional(),
  reason: z.string().trim().min(3).max(500),
});

/**
 * Which children are nowhere near the stop they were given.
 *
 * The check nobody could run before: a stop was picked from a list by hand
 * and no child had a location to compare it against, so a mistake stayed
 * invisible until somebody was expected to walk a kilometre in the dark.
 * Children with no address yet are reported separately — an unfilled address
 * is the thing to fix, not a row to leave out of the count.
 */
router.get(
  '/transport-assignments/stop-distances',
  authorize(P.ASSIGNMENT_VIEW),
  validate({
    query: z.object({
      farMeters: z.coerce.number().int().min(100).max(10_000).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await placeService.stopDistanceReport(contextFrom(req), req.query)),
  ),
);

/**
 * The stops nearest one child's home, for the form that assigns them.
 *
 * Answers `{ home: null, stops: [] }` when the child has no located address,
 * which is every child until a school fills them in — not an error, just
 * nothing to suggest from.
 */
router.get(
  '/students/:id/nearest-stops',
  authorize(P.ASSIGNMENT_VIEW),
  validate({
    params: idParam,
    query: z.object({
      routeId: objectId.optional(),
      limit: z.coerce.number().int().min(1).max(20).default(5),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await placeService.nearestStopsForStudent(contextFrom(req), req.params.id, req.query),
    ),
  ),
);

router.post(
  '/transport-assignments',
  writeLimiter,
  authorize(P.ASSIGNMENT_CREATE),
  validate({ body: assignSchema }),
  asyncHandler(async (req, res) => {
    const result = await assignmentService.assignStudent(contextFrom(req), req.body, { req });
    return created(res, result);
  }),
);

router.post(
  '/transport-assignments/:id/end',
  writeLimiter,
  authorize(P.ASSIGNMENT_UPDATE),
  validate({ params: idParam, body: endAssignmentSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await assignmentService.endAssignment(contextFrom(req), req.params.id, { ...req.body, req })),
  ),
);

/** The breakdown workflow: move a whole bus-load temporarily (docs/WORKFLOWS.md §3). */
router.post(
  '/transport-assignments/transfer',
  writeLimiter,
  authorize(P.ASSIGNMENT_CREATE, P.BUS_ASSIGN),
  validate({ body: transferSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await assignmentService.transferBusTemporarily(contextFrom(req), { ...req.body, req })),
  ),
);

router.get(
  '/students/:id/transport-history',
  authorize(P.ASSIGNMENT_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await assignmentService.assignmentHistoryFor(contextFrom(req), req.params.id)),
  ),
);

/** The manifest for a bus, used by the admin fleet view and by the crew app. */
router.get(
  '/buses/:id/manifest',
  authorizeAny(P.MANIFEST_VIEW, P.ASSIGNMENT_VIEW),
  validate({
    params: idParam,
    query: z.object({ tripType: z.enum(['MORNING', 'AFTERNOON']).optional() }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await assignmentService.studentsOnBus(contextFrom(req), req.params.id, { tripType: req.query.tripType })),
  ),
);

export default router;
