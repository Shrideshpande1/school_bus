/**
 * Controller factory.
 *
 * Controllers are thin by contract (docs/CODING_STANDARDS.md): read the
 * request, call the service, shape the response. Eleven collections need the
 * same five handlers, so they are generated rather than copied.
 *
 * The one thing every handler does is build the tenant context from
 * `req.tenant` — never from the body, never from the query string. That is the
 * boundary `resolveTenant` established, carried into the data layer.
 */
import { ok, created, page } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Tenant context for a request.
 *
 * `actor` carries the principal so services can apply relationship scoping — a
 * contractor administrator's `contractorId` narrows every fleet query.
 */
export const contextFrom = (req) => ({
  schoolId: req.tenant?.schoolId,
  actor: req.user,
});

/**
 * @param {object} service  an object with list/get/create/update/deactivate
 * @param {object} [options]
 * @param {string} [options.idParam] the route parameter holding the resource id
 */
export function createCrudController(service, { idParam = 'id' } = {}) {
  return {
    list: asyncHandler(async (req, res) => {
      const { items, total, page: pageNo, limit } = await service.list(contextFrom(req), {
        query: req.query,
      });
      return page(res, items, { total, page: pageNo, limit });
    }),

    get: asyncHandler(async (req, res) =>
      ok(res, await service.get(contextFrom(req), req.params[idParam])),
    ),

    create: asyncHandler(async (req, res) =>
      created(res, await service.create(contextFrom(req), req.body, { req })),
    ),

    update: asyncHandler(async (req, res) =>
      ok(res, await service.update(contextFrom(req), req.params[idParam], req.body, { req })),
    ),

    deactivate: asyncHandler(async (req, res) =>
      ok(
        res,
        await service.deactivate(contextFrom(req), req.params[idParam], {
          reason: req.body?.reason,
          req,
        }),
      ),
    ),
  };
}

export default createCrudController;
