/**
 * Calendar routes — timetables, events and holidays.
 *
 * Grouped in one router because they are one subject to the people reading
 * them, and because `/me/calendar` answers all three at once for a family.
 *
 * Permissions split the way responsibility does: a teacher publishes their
 * own class's timetable (`timetable.publish`, narrowed by relationship inside
 * the service), the office runs the events and declares the holidays, and
 * everybody can read.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { WEEKDAY, EVENT_KIND, HOLIDAY_KIND } from '../../constants/domain.js';
import * as calendar from '../../services/calendarService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const publicIdParam = z.object({ id: z.string().trim().min(3).max(24) });
const classIdParam = z.object({ classId: objectId });

const window = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

/** `HH:mm`, matching the models. Rejected here so a bad one never stores. */
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm, 24-hour.');

const periodSchema = z.object({
  day: z.enum(Object.values(WEEKDAY)),
  order: z.coerce.number().int().min(1).max(20),
  startTime: time,
  endTime: time,
  subject: z.string().trim().min(1).max(80),
  teacherName: z.string().trim().max(120).optional(),
  room: z.string().trim().max(40).optional(),
  isBreak: z.boolean().optional(),
});

/* -------------------------------------------------------------------------- */
/* A family's own calendar                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Declared first so the literal path wins, and taking no identifier: a parent
 * cannot ask for another family's calendar because there is nowhere to name
 * one.
 */
router.get(
  '/me/calendar',
  authorize(P.EVENT_VIEW),
  validate({ query: window }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.familyCalendar(contextFrom(req), req.user.id, req.query)),
  ),
);

/* -------------------------------------------------------------------------- */
/* Timetables                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  '/timetables',
  authorize(P.TIMETABLE_VIEW),
  validate({ query: z.object({ classId: objectId.optional() }) }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.listTimetables(contextFrom(req), req.query)),
  ),
);

router.get(
  '/timetables/class/:classId',
  authorize(P.TIMETABLE_VIEW),
  validate({ params: classIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.getTimetableFor(contextFrom(req), req.params.classId)),
  ),
);

router.get(
  '/timetables/class/:classId/history',
  authorize(P.TIMETABLE_VIEW),
  validate({ params: classIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.timetableHistory(contextFrom(req), req.params.classId)),
  ),
);

/**
 * Publishing supersedes rather than edits, so there is no PATCH here on
 * purpose: a changed timetable is a new version, which is what lets a parent
 * see that Wednesday moved.
 */
router.post(
  '/timetables',
  writeLimiter,
  authorize(P.TIMETABLE_PUBLISH),
  validate({
    body: z.object({
      classId: objectId,
      sectionId: objectId.nullable().optional(),
      academicYear: z.string().trim().max(20).optional(),
      periods: z.array(periodSchema).min(1).max(100),
      changeNote: z.string().trim().max(300).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await calendar.publishTimetable(contextFrom(req), req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

const eventBody = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional(),
  kind: z.enum(Object.values(EVENT_KIND)).optional(),
  startsOn: z.coerce.date(),
  endsOn: z.coerce.date().nullable().optional(),
  startTime: time.optional(),
  endTime: time.optional(),
  venue: z.string().trim().max(160).optional(),
  classIds: z.array(objectId).max(100).optional(),
  affectsTransport: z.boolean().optional(),
  transportNote: z.string().trim().max(300).optional(),
});

router.get(
  '/events',
  authorize(P.EVENT_VIEW),
  validate({ query: window.extend({ kind: z.enum(Object.values(EVENT_KIND)).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await calendar.listEvents(contextFrom(req), req.query))),
);

router.post(
  '/events',
  writeLimiter,
  authorize(P.EVENT_MANAGE),
  validate({ body: eventBody }),
  asyncHandler(async (req, res) =>
    created(res, await calendar.createEvent(contextFrom(req), req.body, { req })),
  ),
);

router.patch(
  '/events/:id',
  writeLimiter,
  authorize(P.EVENT_MANAGE),
  validate({ params: publicIdParam, body: eventBody.partial() }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.updateEvent(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

router.post(
  '/events/:id/cancel',
  writeLimiter,
  authorize(P.EVENT_MANAGE),
  validate({ params: publicIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.cancelEvent(contextFrom(req), req.params.id, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Holidays                                                                   */
/* -------------------------------------------------------------------------- */

router.get(
  '/holidays',
  authorize(P.EVENT_VIEW),
  validate({ query: window }),
  asyncHandler(async (req, res) => ok(res, await calendar.listHolidays(contextFrom(req), req.query))),
);

router.post(
  '/holidays',
  writeLimiter,
  authorize(P.HOLIDAY_MANAGE),
  validate({
    body: z.object({
      name: z.string().trim().min(1).max(160),
      note: z.string().trim().max(500).optional(),
      kind: z.enum(Object.values(HOLIDAY_KIND)).optional(),
      date: z.coerce.date(),
      endDate: z.coerce.date().nullable().optional(),
      // Defaulted true on the model: declaring a holiday usually does stop
      // the buses, and the exception should be the thing that is typed.
      affectsTransport: z.boolean().optional(),
      academicYear: z.string().trim().max(20).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await calendar.declareHoliday(contextFrom(req), req.body, { req })),
  ),
);

router.post(
  '/holidays/:id/withdraw',
  writeLimiter,
  authorize(P.HOLIDAY_MANAGE),
  validate({ params: publicIdParam }),
  asyncHandler(async (req, res) =>
    ok(res, await calendar.withdrawHoliday(contextFrom(req), req.params.id, { req })),
  ),
);

export default router;
