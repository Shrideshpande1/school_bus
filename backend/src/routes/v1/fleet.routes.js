/**
 * Fleet routes — contractors, buses and devices.
 *
 * Every route declares the permission it needs. The chain beneath is
 * `authenticate -> resolveTenant -> requireTenant -> authorize -> validate`,
 * applied once at the router rather than per route so none can be forgotten.
 */
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { createCrudController, contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';

import * as busService from '../../services/busService.js';
import { createCrudService } from '../../services/crudService.js';
import { contractorRepo } from '../../repositories/index.js';
import { AUDIT_ACTION } from '../../constants/domain.js';
import * as deviceService from '../../services/deviceService.js';

import {
  idParam,
  contractorCreateSchema,
  contractorUpdateSchema,
  busCreateSchema,
  busUpdateSchema,
  busListQuery,
  deviceRegisterSchema,
  deviceRevokeSchema,
  deviceListQuery,
} from '../../validators/fleetValidators.js';
import { z } from 'zod';
import { paginationQuery } from '../../middleware/validate.js';
import { asBoolean } from '../../utils/pagination.js';

const router = Router();

// Everything below requires a signed-in user acting within a school.
router.use(authenticate, resolveTenant, requireTenant);

/* -------------------------------------------------------------------------- */
/* Contractors                                                                */
/* -------------------------------------------------------------------------- */

const contractorService = createCrudService({
  repo: contractorRepo,
  resourceType: 'Contractor',
  createdAction: AUDIT_ACTION.USER_CREATED,
  updatedAction: AUDIT_ACTION.USER_UPDATED,
  label: (doc) => doc?.name,
  auditFields: ['name', 'contactPerson', 'phone', 'email', 'contractEndsOn', 'isActive'],
});

const contractors = createCrudController(contractorService, {
  filterSpec: { isActive: asBoolean },
});

router.get(
  '/contractors',
  authorize(P.CONTRACTOR_VIEW),
  validate({ query: paginationQuery.extend({ isActive: z.enum(['true', 'false']).optional() }) }),
  contractors.list,
);
router.get('/contractors/:id', authorize(P.CONTRACTOR_VIEW), validate({ params: idParam }), contractors.get);
router.post(
  '/contractors',
  writeLimiter,
  authorize(P.CONTRACTOR_CREATE),
  validate({ body: contractorCreateSchema }),
  contractors.create,
);
router.patch(
  '/contractors/:id',
  writeLimiter,
  authorize(P.CONTRACTOR_UPDATE),
  validate({ params: idParam, body: contractorUpdateSchema }),
  contractors.update,
);

/* -------------------------------------------------------------------------- */
/* Buses                                                                      */
/* -------------------------------------------------------------------------- */

router.get(
  '/buses',
  authorize(P.BUS_VIEW),
  validate({ query: busListQuery }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await busService.listBuses(contextFrom(req), req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

/** Seat usage across the fleet. Declared before `/buses/:id` so it is not eaten by it. */
router.get(
  '/buses/capacity',
  authorize(P.BUS_VIEW),
  asyncHandler(async (req, res) => ok(res, await busService.fleetCapacity(contextFrom(req)))),
);

router.get(
  '/buses/:id',
  authorize(P.BUS_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await busService.getBus(contextFrom(req), req.params.id))),
);

router.post(
  '/buses',
  writeLimiter,
  authorize(P.BUS_CREATE),
  validate({ body: busCreateSchema }),
  asyncHandler(async (req, res) =>
    created(res, await busService.createBus(contextFrom(req), req.body, { req })),
  ),
);

router.patch(
  '/buses/:id',
  writeLimiter,
  authorize(P.BUS_UPDATE),
  validate({ params: idParam, body: busUpdateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await busService.updateBus(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/* -------------------------------------------------------------------------- */
/* Devices                                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  '/devices',
  authorize(P.DEVICE_VIEW),
  validate({ query: deviceListQuery }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await deviceService.listDevices(
      contextFrom(req),
      req.query,
    );
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.post(
  '/devices',
  writeLimiter,
  authorize(P.DEVICE_REGISTER),
  validate({ body: deviceRegisterSchema }),
  asyncHandler(async (req, res) =>
    created(res, await deviceService.registerDevice(contextFrom(req), req.body, { req })),
  ),
);

/**
 * Revoking is a POST to a sub-resource rather than a DELETE: the record is kept,
 * because a device that reported a bus's position is part of that trip's history.
 */
router.post(
  '/devices/:id/revoke',
  writeLimiter,
  authorize(P.DEVICE_REVOKE),
  validate({ params: idParam, body: deviceRevokeSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await deviceService.revokeDevice(contextFrom(req), req.params.id, { reason: req.body.reason, req })),
  ),
);

export default router;
