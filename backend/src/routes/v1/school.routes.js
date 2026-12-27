/**
 * A school's own record.
 *
 * `School.settings` has six fields that change real behaviour — whether a
 * vehicle check gates the start of a trip, how many minutes before a stop a
 * parent is told, whether an override needs an administrator, how long location
 * history is kept — and `School.features` has six more. Both were writable only
 * through `PATCH /platform/schools/:schoolId`, which needs
 * `platform.cross_tenant`. So a school administrator held `school.update` and
 * could not reach a single one of them: the settings they are meant to own
 * required a platform operator.
 *
 * This is the tenant-scoped half. It takes no identifier — the school is the
 * caller's own, derived from the principal by `resolveTenant`, the same reason
 * `/me/children` and `/me/classes` take none.
 *
 * `status` and `slug` are deliberately absent. Suspending a tenant is a
 * platform decision with its own permission and its own audit trail, and a
 * school must not be able to lift its own suspension by PATCHing itself.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, latitude, longitude } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';
import * as schoolService from '../../services/schoolService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const contact = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254).optional().or(z.literal('')),
  phone: z.string().trim().max(20).optional(),
  designation: z.string().trim().max(80).optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  address: z
    .object({
      line1: z.string().trim().max(200).optional(),
      line2: z.string().trim().max(200).optional(),
      /** The locality — the part of an Indian address a driver actually uses. */
      area: z.string().trim().max(120).optional(),
      landmark: z.string().trim().max(200).optional(),
      city: z.string().trim().max(80).optional(),
      district: z.string().trim().max(80).optional(),
      state: z.string().trim().max(80).optional(),
      postalCode: z.string().trim().max(16).optional(),
      country: z.string().trim().max(80).optional(),
    })
    .optional(),

  /*
   * The campus pin, dropped on a map.
   *
   * Sent as plain lat/lng rather than GeoJSON: a form has two numbers, and
   * the [lng, lat] inversion is the single most common geographic bug there
   * is. `toPoint` does the conversion in one place.
   */
  location: z.object({ lat: latitude, lng: longitude }).nullable().optional(),
  primaryContact: contact.optional(),
  emergencyContact: contact.optional(),
  timezone: z.string().trim().max(64).optional(),
  locale: z.string().trim().max(16).optional(),
  settings: z
    .object({
      requireVehicleChecklist: z.boolean().optional(),
      notifyOnStopApproach: z.boolean().optional(),
      stopApproachMinutes: z.coerce.number().int().min(1).max(30).optional(),
      notifyParentsOnDeviation: z.boolean().optional(),
      reconciliationOverrideRequiresAdmin: z.boolean().optional(),
      locationRetentionDays: z.coerce.number().int().min(1).max(365).optional(),
      complaintResponseHours: z.coerce.number().int().min(1).max(720).optional(),
      autoCreateTrips: z.boolean().optional(),
      /*
       * A set of weekdays, 0 (Sunday) to 6. Non-empty, because a school that
       * runs on no day at all is a school whose crews open the app to nothing
       * every morning, and a settings form is not where anybody would look
       * for the cause.
       */
      operatingDays: z
        .array(z.coerce.number().int().min(0).max(6))
        .min(1)
        .max(7)
        .refine((days) => new Set(days).size === days.length, 'Days must be distinct.')
        .optional(),
    })
    .optional(),
});

router.get(
  '/school',
  authorize(P.SCHOOL_VIEW),
  asyncHandler(async (req, res) => ok(res, await schoolService.getOwnSchool(contextFrom(req)))),
);

router.patch(
  '/school',
  writeLimiter,
  authorize(P.SCHOOL_UPDATE),
  validate({ body: updateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await schoolService.updateOwnSchool(contextFrom(req), req.body, { req })),
  ),
);

export default router;
