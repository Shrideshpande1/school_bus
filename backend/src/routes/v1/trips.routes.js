/**
 * Trip and attendance routes.
 *
 * The permission split here is the safety rule from docs/RBAC.md: a driver may
 * start and end a trip but may not touch the manifest, and a caretaker may do
 * both. A driver working a student list is a driver not watching the road.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize, authorizeAny, requireOwnChild } from '../../middleware/authorize.js';
import { validate, objectId, resourceId, clientEventId, coordinates, serviceDate } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { TRIP_STATUS, TRIP_TYPE, CHECKLIST_ITEMS, ATTENDANCE_EVENT } from '../../constants/domain.js';

import * as tripService from '../../services/tripService.js';
import * as attendanceService from '../../services/attendanceService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const tripIdParam = z.object({ tripId: resourceId });

/* -------------------------------------------------------------------------- */
/* Reading trips                                                              */
/* -------------------------------------------------------------------------- */

router.get(
  '/trips',
  authorize(P.TRIP_VIEW),
  validate({
    query: z.object({
      serviceDate: serviceDate.optional(),
      status: z.enum(Object.values(TRIP_STATUS)).optional(),
      tripType: z.enum(Object.values(TRIP_TYPE)).optional(),
      busId: objectId.optional(),
      limit: z.coerce.number().int().positive().max(200).default(50),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await tripService.listTrips(contextFrom(req), req.query))),
);

/**
 * Today's trips for the signed-in crew member.
 *
 * Declared before `/trips/:tripId` so the literal path wins, and it takes no
 * identifier — a driver sitting in a bus should not have to find their own trip
 * in a list.
 */
/**
 * Can the fleet run today, and if not, what is missing?
 *
 * Asked before anything is created. Every blocker names the screen that fixes
 * it, so the answer to "why is there no trip" is never "look around".
 */
router.get(
  '/trips/readiness',
  authorize(P.TRIP_VIEW),
  validate({ query: z.object({ serviceDate: serviceDate.optional() }) }),
  asyncHandler(async (req, res) =>
    ok(res, await tripService.dayReadiness(contextFrom(req), { serviceDate: req.query.serviceDate })),
  ),
);

router.get(
  '/trips/mine',
  authorize(P.TRIP_VIEW),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await tripService.crewTripsToday(contextFrom(req), {
        // `staffId` links the user to their Driver or Caretaker record.
        driverId: req.user.staffId,
        caretakerId: req.user.staffId,
      }),
    ),
  ),
);

router.get(
  '/trips/:tripId',
  authorize(P.TRIP_VIEW),
  validate({ params: tripIdParam }),
  asyncHandler(async (req, res) => ok(res, await tripService.getTrip(contextFrom(req), req.params.tripId))),
);

router.get(
  '/trips/:tripId/events',
  authorizeAny(P.TRIP_VIEW, P.MANIFEST_VIEW),
  validate({ params: tripIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.tripEvents(contextFrom(req), req.params.tripId)),
  ),
);

/* -------------------------------------------------------------------------- */
/* Trip lifecycle                                                             */
/* -------------------------------------------------------------------------- */

router.post(
  '/trips',
  writeLimiter,
  authorize(P.TRIP_CREATE),
  validate({
    body: z.object({
      busId: objectId,
      routeId: objectId,
      tripType: z.enum(Object.values(TRIP_TYPE)),
      serviceDate: serviceDate.optional(),
      driverId: objectId.nullable().optional(),
      caretakerId: objectId.nullable().optional(),
      /*
       * The exception to `SC-27`: an exam shuttle on a day the school is
       * shut. Refusing outright would make the holiday calendar a trap, and
       * the refusal already tells the caller to create it anyway — which
       * until this flag existed on the route there was no way to do. Not a
       * permission of its own: whoever may create a trip may create this one,
       * and the audit row records that it was taken.
       */
      allowOnHoliday: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { allowOnHoliday = false, ...body } = req.body;

    return created(
      res,
      await tripService.createTrip(contextFrom(req), body, { req, allowOnHoliday }),
    );
  }),
);

/**
 * Set or change the crew on a trip that has not started.
 *
 * The repair for a day assembled in the wrong order. One trip exists per bus
 * per day per direction, so an uncrewed one could not be replaced — the office
 * had a scheduled run nobody could work and no way to fix it.
 */
router.patch(
  '/trips/:tripId/crew',
  writeLimiter,
  authorize(P.TRIP_CREATE),
  validate({
    params: tripIdParam,
    body: z
      .object({
        driverId: objectId.optional(),
        caretakerId: objectId.nullable().optional(),
      })
      .refine((b) => b.driverId || b.caretakerId !== undefined, {
        message: 'Name a driver, a caretaker, or both.',
      }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await tripService.assignCrew(contextFrom(req), req.params.tripId, req.body, { req })),
  ),
);

router.post(
  '/trips/:tripId/checklist',
  authorize(P.CHECKLIST_SUBMIT),
  validate({
    params: tripIdParam,
    body: z.object({
      items: z
        .array(
          z.object({
            item: z.enum(CHECKLIST_ITEMS),
            ok: z.boolean(),
            note: z.string().trim().max(300).optional(),
          }),
        )
        .min(1),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await tripService.submitChecklist(contextFrom(req), req.params.tripId, req.body.items, { req })),
  ),
);

router.post(
  '/trips/:tripId/start',
  authorize(P.TRIP_START),
  validate({
    params: tripIdParam,
    body: z.object({ location: coordinates.optional() }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await tripService.startTrip(contextFrom(req), req.params.tripId, { ...req.body, req })),
  ),
);

/** Read-only: lets the crew see the state before trying to end the trip. */
router.get(
  '/trips/:tripId/reconciliation',
  authorizeAny(P.TRIP_VIEW, P.MANIFEST_VIEW),
  validate({ params: tripIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await tripService.reconcile(contextFrom(req), req.params.tripId)),
  ),
);

/**
 * Complete a trip.
 *
 * Blocks with RECONCILIATION_INCOMPLETE while any child is still marked on
 * board. `override` requires `trip.override_reconciliation`, which crews do not
 * hold — clearing an unaccounted child is a decision for the school office.
 */
router.post(
  '/trips/:tripId/complete',
  authorize(P.TRIP_END),
  validate({
    params: tripIdParam,
    body: z.object({
      location: coordinates.optional(),
      override: z.boolean().default(false),
      overrideReason: z.string().trim().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    if (req.body.override && !req.user.permissions.has(P.TRIP_OVERRIDE_RECONCILIATION)) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message:
            'Completing a trip with a student unaccounted for needs a school administrator. Contact the office.',
          correlationId: req.correlationId,
        },
      });
    }

    return ok(
      res,
      await tripService.completeTrip(contextFrom(req), req.params.tripId, { ...req.body, req }),
    );
  }),
);

router.post(
  '/trips/:tripId/status',
  authorizeAny(P.TRIP_START, P.TRIP_END, P.INCIDENT_CREATE),
  validate({
    params: tripIdParam,
    body: z.object({
      status: z.enum(Object.values(TRIP_STATUS)),
      reason: z.string().trim().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await tripService.changeStatus(contextFrom(req), req.params.tripId, req.body.status, {
        reason: req.body.reason,
        req,
      }),
    ),
  ),
);

/* -------------------------------------------------------------------------- */
/* Attendance                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Every attendance write carries a device-generated `clientEventId`. It is
 * required, not optional: without it a retry on a flaky connection creates a
 * duplicate boarding and the reconciliation count goes wrong.
 */
const attendanceBody = z.object({
  studentId: objectId,
  clientEventId,
  location: coordinates.optional(),
  locationAccuracy: z.coerce.number().min(0).max(10_000).optional(),
  occurredAt: z.coerce.date().optional(),
  stopId: objectId.optional(),
  deviceId: z.string().trim().max(128).optional(),
  notes: z.string().trim().max(500).optional(),
});

router.post(
  '/trips/:tripId/board',
  authorize(P.STUDENT_BOARD),
  validate({ params: tripIdParam, body: attendanceBody }),
  asyncHandler(async (req, res) => {
    const result = await attendanceService.markBoarded(
      contextFrom(req),
      { tripId: req.params.tripId, ...req.body },
      { req },
    );
    // A replay is a success, not a conflict — the device cannot know its first
    // attempt landed, so resending must look the same as sending once.
    return result.duplicate ? ok(res, result) : created(res, result);
  }),
);

router.post(
  '/trips/:tripId/offboard',
  authorize(P.STUDENT_OFFBOARD),
  validate({ params: tripIdParam, body: attendanceBody }),
  asyncHandler(async (req, res) => {
    const result = await attendanceService.markOffboarded(
      contextFrom(req),
      { tripId: req.params.tripId, ...req.body },
      { req },
    );
    return result.duplicate ? ok(res, result) : created(res, result);
  }),
);

router.post(
  '/trips/:tripId/absent',
  authorize(P.STUDENT_MARK_ABSENT),
  validate({
    params: tripIdParam,
    body: attendanceBody.extend({ reason: z.string().trim().max(300).optional() }),
  }),
  asyncHandler(async (req, res) => {
    const result = await attendanceService.markAbsent(
      contextFrom(req),
      { tripId: req.params.tripId, ...req.body },
      { req },
    );
    return result.duplicate ? ok(res, result) : created(res, result);
  }),
);

/**
 * Offline synchronisation.
 *
 * Takes a batch queued on the device and returns a result per event, because a
 * batch is not all-or-nothing: three good events should land even if a fourth
 * names a student who has since left the manifest.
 */
router.post(
  '/trips/attendance/sync',
  authorizeAny(P.STUDENT_BOARD, P.STUDENT_OFFBOARD),
  validate({
    body: z.object({
      events: z
        .array(
          attendanceBody.extend({
            tripId: objectId,
            eventType: z.enum(Object.values(ATTENDANCE_EVENT)),
            reason: z.string().trim().max(300).optional(),
          }),
        )
        .min(1)
        // A device queueing more than this has a problem the server cannot fix.
        .max(200),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.syncOfflineEvents(contextFrom(req), req.body.events, { req })),
  ),
);

/**
 * One child's travel history.
 *
 * `requireOwnChild` was missing here, and that was a leak rather than an
 * omission with no consequence. A parent holds `child.transport.view`, so the
 * `authorizeAny` above admitted them — and `studentHistory` scopes on
 * `schoolId` alone. Any parent could therefore read **any** child in their
 * school: every boarding, every stop, every bus, every time, by walking ids.
 *
 * `CLAUDE.md` states the rule outright — *never expose a parent to
 * buses/students outside their authorized relationships* — and `PA-01` is
 * built on it. The guard already existed and is applied on the student record
 * itself in `people.routes.js`; it simply was not applied to the child's
 * movements, which is the more sensitive of the two.
 *
 * Staff pass through on `student.view`, bounded by the tenant as everywhere
 * else.
 */
router.get(
  '/students/:id/attendance',
  authorizeAny(P.STUDENT_VIEW, P.CHILD_TRANSPORT_VIEW),
  validate({ params: z.object({ id: resourceId }) }),
  requireOwnChild((req) => req.params.id),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.studentHistory(contextFrom(req), req.params.id)),
  ),
);

export default router;
