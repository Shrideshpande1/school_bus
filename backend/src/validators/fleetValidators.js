/**
 * Fleet and route request schemas.
 *
 * Allowlists: `validate()` replaces the request part with the parsed result, so
 * a field not declared here never reaches a service. That is what stops a
 * client slipping `schoolId` or `publicId` into a create.
 */
import { z } from 'zod';
import { resourceId, objectId, paginationQuery, latitude, longitude } from '../middleware/validate.js';
import { BUS_OWNERSHIP, BUS_STATUS, CREW_MODE, DEVICE_STATUS } from '../constants/domain.js';

const timeOfDay = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 07:40.');

export const idParam = z.object({ id: resourceId });

/* -------------------------------------------------------------------------- */
/* Contractors                                                                */
/* -------------------------------------------------------------------------- */

export const contractorCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).optional(),
  contactPerson: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  address: z
    .object({
      line1: z.string().trim().max(200).optional(),
      city: z.string().trim().max(80).optional(),
      state: z.string().trim().max(80).optional(),
      postalCode: z.string().trim().max(16).optional(),
    })
    .optional(),
  registrationNumber: z.string().trim().max(60).optional(),
  taxId: z.string().trim().max(40).optional(),
  contractStartsOn: z.coerce.date().optional(),
  contractEndsOn: z.coerce.date().optional(),
  notes: z.string().max(2000).optional(),
});

export const contractorUpdateSchema = contractorCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

/* -------------------------------------------------------------------------- */
/* Buses                                                                      */
/* -------------------------------------------------------------------------- */

const busFields = {
  fleetNumber: z.string().trim().min(1).max(20),
  ownershipType: z.enum(Object.values(BUS_OWNERSHIP)),
  contractorId: objectId.nullable().optional(),
  registrationNumber: z.string().trim().min(4).max(20).toUpperCase(),
  chassisNumber: z.string().trim().min(4).max(40).toUpperCase(),
  engineNumber: z.string().trim().max(40).toUpperCase().optional(),
  make: z.string().trim().max(60).optional(),
  model: z.string().trim().max(60).optional(),
  manufacturedYear: z.coerce.number().int().min(1980).max(2100).optional(),
  colour: z.string().trim().max(30).optional(),
  capacity: z.coerce.number().int().min(1).max(120),
  /*
   * Optional, and defaulted by the model rather than here, so that every
   * caller written before one-person vehicles existed — the seeder, the
   * importer, an integration — keeps producing two-crew buses rather than
   * silently handing drivers the manifest.
   */
  crewMode: z.enum(Object.values(CREW_MODE)).optional(),
  defaultRouteId: objectId.nullable().optional(),
  defaultDriverId: objectId.nullable().optional(),
  defaultCaretakerId: objectId.nullable().optional(),
  features: z
    .object({
      hasGpsDevice: z.boolean().optional(),
      hasCamera: z.boolean().optional(),
      hasFirstAidKit: z.boolean().optional(),
      hasFireExtinguisher: z.boolean().optional(),
      isWheelchairAccessible: z.boolean().optional(),
    })
    .optional(),
  notes: z.string().max(2000).optional(),
};

export const busCreateSchema = z.object(busFields);

/**
 * Chassis number is omitted from updates on purpose. It is the vehicle's
 * permanent identity; changing it means this is a different vehicle, which is a
 * new record, not an edit.
 */
export const busUpdateSchema = z
  .object({ ...busFields, status: z.enum(Object.values(BUS_STATUS)) })
  .partial()
  .omit({ chassisNumber: true });

export const busListQuery = paginationQuery.extend({
  status: z.enum(Object.values(BUS_STATUS)).optional(),
  ownershipType: z.enum(Object.values(BUS_OWNERSHIP)).optional(),
  contractorId: objectId.optional(),
});

/* -------------------------------------------------------------------------- */
/* Devices                                                                    */
/* -------------------------------------------------------------------------- */

export const deviceRegisterSchema = z.object({
  busId: objectId,
  deviceId: z.string().trim().min(8).max(128),
  label: z.string().trim().max(120).optional(),
  deviceType: z.enum(['PHONE', 'TABLET', 'GPS_TRACKER']).default('PHONE'),
  userId: objectId.nullable().optional(),
  platform: z.string().trim().max(40).optional(),
  osVersion: z.string().trim().max(40).optional(),
  appVersion: z.string().trim().max(40).optional(),
});

export const deviceRevokeSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const deviceListQuery = paginationQuery.extend({
  busId: objectId.optional(),
  status: z.enum(Object.values(DEVICE_STATUS)).optional(),
});

/* -------------------------------------------------------------------------- */
/* Routes and stops                                                           */
/* -------------------------------------------------------------------------- */

export const routeCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().max(20).toUpperCase().optional(),
  description: z.string().max(500).optional(),
  area: z.string().trim().max(120).optional(),
  /** Human-ordered at the boundary; converted to GeoJSON in the service. */
  path: z.array(z.object({ lat: latitude, lng: longitude })).max(2000).optional(),
  corridorMeters: z.coerce.number().int().min(30).max(1000).optional(),
  morningStartTime: timeOfDay.optional(),
  afternoonStartTime: timeOfDay.optional(),
});

export const routeUpdateSchema = routeCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const stopCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  landmark: z.string().trim().max(200).optional(),
  lat: latitude,
  lng: longitude,
  /** Omit to append. Supply to insert, shifting later stops down. */
  sequence: z.coerce.number().int().min(1).optional(),
  geofenceRadiusMeters: z.coerce.number().int().min(20).max(500).optional(),
  morningArrivalTime: timeOfDay.optional(),
  afternoonArrivalTime: timeOfDay.optional(),
  dwellMinutes: z.coerce.number().int().min(0).max(30).optional(),
  isSchool: z.boolean().optional(),
  notes: z.string().max(500).optional(),
});

export const stopUpdateSchema = stopCreateSchema.partial().omit({ sequence: true }).extend({
  isActive: z.boolean().optional(),
});

/**
 * Reordering takes the complete list, not a delta — the service rewrites every
 * sequence so there is no intermediate state with two stops in one position.
 */
export const reorderStopsSchema = z.object({
  stopIds: z.array(objectId).min(1).max(200),
});

export const routeIdParam = z.object({ routeId: resourceId });
export const stopIdParam = z.object({ stopId: resourceId });
export const routeStopParams = z.object({ routeId: resourceId, stopId: resourceId });
