/**
 * The organisation chart.
 *
 * Three shapes behind two paths, chosen by whether a school is in context:
 *
 *   GET /org-chart                          the platform tree — system admin only
 *   GET /org-chart  + x-school-id           that school's tree
 *   GET /org-chart/nodes/:group/:id/children  one branch of it, on demand
 *
 * One path for the first two because it is one picture, read from a different
 * height. `resolveTenant` has already decided which height the caller is
 * standing at, and a contractor's tree is narrowed by the same `req.scope`
 * every other read uses — there is nothing role-specific in this file. Which
 * *branches* a tree contains is decided in the service, against the caller's
 * own permissions.
 */
import { Router } from 'express';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, page } from '../../utils/response.js';
import { forbidden } from '../../errors/AppError.js';
import { contextFrom } from '../../controllers/crudController.js';
import { groupParams, groupQuery, searchQuery } from '../../validators/orgChartValidators.js';
import * as orgChartService from '../../services/orgChart/index.js';

const router = Router();

/*
 * Middleware on each route, not on the router.
 *
 * This router is mounted at '/' and, to escape the `requireTenant` the other
 * root-mounted routers apply, it is mounted *before* them. A `router.use()`
 * here would therefore run for every path in the API, not just these two —
 * `authenticate` and `resolveTenant` would both run twice per request, and
 * `resolveTenant` writes a security log every time a system admin acts inside
 * a tenant. Two rows per request is not a cosmetic problem: that log is the
 * audit trail for cross-tenant access.
 *
 * Spread into each route rather than copied. An array spread into `router.get`
 * is middleware for that path only; it is not a mount.
 */
const chain = [authenticate, resolveTenant, authorize(P.ORG_CHART_VIEW)];

router.get(
  '/org-chart',
  ...chain,
  asyncHandler(async (req, res) => {
    if (req.tenant?.schoolId) {
      return ok(res, await orgChartService.schoolChart(contextFrom(req)));
    }

    /*
     * No school in context. Only a system admin reaches here — every other
     * role's tenant is derived from their own account and is always set — but
     * the check is explicit rather than implied, because "no tenant" is also
     * what a misconfigured principal looks like.
     */
    if (!req.user?.permissions.has(P.CROSS_TENANT_ACCESS)) {
      throw forbidden('This chart requires a school.');
    }

    return ok(res, await orgChartService.platformChart());
  }),
);

/**
 * One lazily-loaded branch.
 *
 * `requireTenant` here and not on the chart above: a group is meaningless
 * without a school — there is no platform-wide "children of class X" — whereas
 * the chart itself has a shape for a system admin who has not chosen one. That
 * is the only difference between the two chains, so it is named here rather
 * than hidden inside `chain`.
 *
 * Three different refusals, and they mean different things:
 *   422  the group is not one we have, or the id is not an id   (validate)
 *   403  this role cannot read that kind of thing at all        (service)
 *   404  that id is not in this school                          (repository)
 */
router.get(
  '/org-chart/nodes/:group/:id/children',
  authenticate,
  resolveTenant,
  requireTenant,
  authorize(P.ORG_CHART_VIEW),
  validate({ params: groupParams, query: groupQuery }),
  asyncHandler(async (req, res) => {
    const { group, id } = req.params;
    const { page: pageNo, limit } = req.query;

    const { children, total } = await orgChartService.groupChildren(contextFrom(req), {
      group,
      id,
      page: pageNo,
      limit,
    });

    // The standard paged envelope, so `meta.hasMore` tells the client whether
    // to offer "show more" rather than the tree carrying a node that is not a
    // thing in the domain.
    return page(res, children, { total, page: pageNo, limit, ref: { group, id } });
  }),
);

/**
 * Find a record, and the way to it.
 *
 * The canvas draws only what has been opened, so a filter over what is on
 * screen cannot find a child — they live behind a branch nobody has opened yet.
 * Each match therefore comes back with the path from the school down to it, so
 * the client can open its way there rather than guessing.
 *
 * Permissioned per kind inside the service, like the chart itself: a contractor
 * searching for a child finds nothing, rather than finding out one exists.
 */
router.get(
  '/org-chart/search',
  authenticate,
  resolveTenant,
  requireTenant,
  authorize(P.ORG_CHART_VIEW),
  validate({ query: searchQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await orgChartService.searchChart(contextFrom(req), req.query)),
  ),
);

export default router;
