/**
 * Account management.
 *
 * The accounts that can sign in, as opposed to the staff and student *records*
 * in `people.routes.js`. A driver has both: a `Driver` document holding their
 * licence and their shifts, and optionally a `User` that lets them open the crew
 * app. Keeping them apart is deliberate — most schools have staff on the roster
 * who never touch the product.
 *
 * Tenant-scoped like everything else. A platform operator reaches it by naming a
 * school with `x-school-id`, which is audited; there is no route here that
 * creates a SYSTEM_ADMIN, and `userService` refuses the role outright.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import {
  validate,
  objectId,
  paginationQuery,
  email,
  phone,
  latitude,
  longitude,
} from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { SCHOOL_SCOPED_ROLES } from '../../constants/roles.js';
import { USER_STATUS } from '../../constants/domain.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import * as userService from '../../services/userService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

const idParam = z.object({ id: objectId });

/**
 * Only school-scoped roles are even expressible here. The service checks it
 * again — this is so the API refuses `SYSTEM_ADMIN` with a validation error
 * rather than letting it reach business logic at all.
 */
const roleEnum = z.enum(SCHOOL_SCOPED_ROLES);

/**
 * Where this person lives.
 *
 * In practice a parent's home, and the address a child inherits when one is
 * created without its own. Held under one schema so the two cannot drift
 * apart in shape.
 */
const placeSchema = z.object({
  line1: z.string().trim().max(200).optional(),
  line2: z.string().trim().max(200).optional(),
  area: z.string().trim().max(120).optional(),
  landmark: z.string().trim().max(200).optional(),
  city: z.string().trim().max(80).optional(),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(16).optional(),
  country: z.string().trim().max(80).optional(),
  location: z.object({ lat: latitude, lng: longitude }).nullable().optional(),
});

const createSchema = z.object({
  role: roleEnum,
  email,
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().max(80).optional(),
  phone: phone.optional(),
  /** The Driver / Caretaker / Teacher record this login belongs to. */
  staffId: objectId.optional(),
  contractorId: objectId.nullable().optional(),
  /** For a PARENT. Verified to be students of this school. */
  childStudentIds: z.array(objectId).max(20).optional(),
  address: placeSchema.optional(),
  // No password field. One is generated and returned once; see userService.
});

const updateSchema = z.object({
  role: roleEnum.optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  phone: phone.optional(),
  staffId: objectId.nullable().optional(),
  contractorId: objectId.nullable().optional(),
  childStudentIds: z.array(objectId).max(20).optional(),
  address: placeSchema.optional(),
});

const listQuery = paginationQuery.extend({
  role: roleEnum.optional(),
  status: z.enum(Object.values(USER_STATUS)).optional(),
});

router.get(
  '/users',
  authorize(P.USER_VIEW),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await userService.listUsers(contextFrom(req), req.query);
    return page(res, items, { total, page: pageNo, limit });
  }),
);

router.get(
  '/users/:id',
  authorize(P.USER_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await userService.getUser(contextFrom(req), req.params.id))),
);

/**
 * The response carries `temporaryPassword` once and never again.
 *
 * It is not stored in plain form, not logged (`redact()` covers the field name),
 * and not retrievable. If the administrator loses it before handing it over,
 * `POST /users/:id/reset-password` issues a new one.
 */
router.post(
  '/users',
  writeLimiter,
  authorize(P.USER_CREATE),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) =>
    created(res, await userService.createAccount(contextFrom(req), req.body, { req })),
  ),
);

router.patch(
  '/users/:id',
  writeLimiter,
  authorize(P.USER_UPDATE),
  validate({ params: idParam, body: updateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await userService.updateAccount(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

router.post(
  '/users/:id/deactivate',
  writeLimiter,
  authorize(P.USER_DEACTIVATE),
  validate({
    params: idParam,
    body: z.object({ reason: z.string().trim().max(500).optional() }),
  }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await userService.deactivateAccount(contextFrom(req), req.params.id, {
        reason: req.body?.reason,
        req,
      }),
    ),
  ),
);

/**
 * With email delivery deferred (CLAUDE.md) there is no self-service reset, so
 * this is the recovery path for a parent who has forgotten their password. It
 * ends every open session and re-gates the account.
 */
router.post(
  '/users/:id/reset-password',
  writeLimiter,
  authorize(P.USER_UPDATE),
  validate({ params: idParam }),
  asyncHandler(async (req, res) =>
    ok(res, await userService.resetPassword(contextFrom(req), req.params.id, { req })),
  ),
);

export default router;
