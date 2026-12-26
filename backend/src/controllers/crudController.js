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
import { parseFilters } from '../utils/pagination.js';

/**
 * Tenant context for a request.
 *
 * `actor` carries the principal, and `scope` carries the relationship boundary
 * below the tenant — a contractor administrator's own buses, crew and routes,
 * resolved once in `resolveTenant` and enforced in the repository the same way
 * `schoolId` is (`PL-28`). Services should not re-derive either.
 */
export const contextFrom = (req) => ({
  schoolId: req.tenant?.schoolId,
  actor: req.user,
  scope: req.scope ?? null,
});

/**
 * @param {object} service  an object with list/get/create/update/deactivate
 * @param {object} [options]
 * @param {string} [options.idParam] the route parameter holding the resource id
 * @param {object} [options.filterSpec] `parseFilters` spec for the list query —
 *   an allowlist of narrowing fields and how to read each one. Absent, the
 *   collection lists unfiltered, which is what every directory did before every
 *   table grew a filter control.
 */
export function createCrudController(service, { idParam = 'id', filterSpec } = {}) {
  return {
    list: asyncHandler(async (req, res) => {
      const { items, total, page: pageNo, limit } = await service.list(contextFrom(req), {
        // Allowlisted, like `sort`: a filter read straight off the query string
        // lets a caller narrow by a field they are not allowed to read and
        // infer its value from whether the row comes back.
        filter: filterSpec ? parseFilters(req.query, filterSpec) : undefined,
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
