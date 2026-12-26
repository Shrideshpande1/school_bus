/**
 * Reports (`SC-18`, `TM-07`) — the surface behind `reports.view`.
 *
 * `reports.view` has been in `constants/permissions.js` and in the school
 * administrator's and transport manager's bundles since M1, and no route has
 * ever referenced it. This file is what makes it a permission rather than a
 * string, and it is the only thing on this router: everything here is a read,
 * so there is no write limiter, no idempotency key and no audit row. A report
 * changes nothing.
 *
 * **No entitlement gate**, deliberately. `CLAUDE.md`: an expired subscription
 * restricts writes and never blocks a read. A school looking at last month's
 * punctuality while its invoice is unpaid is doing nothing that costs us
 * anything, and a lapsed term that hid the school's own operating history
 * would be a hostage-taking rather than a dunning notice.
 *
 * **Four endpoints, not a query language.** The temptation with reporting is
 * to ship a generic aggregation endpoint and let the client compose it; that
 * endpoint is impossible to tenant-check, impossible to index for and
 * impossible to change later. Four named questions, each with its own
 * `$match`, is a surface that can be reasoned about.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';
import * as reports from '../../services/reportService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/**
 * The window, and nothing else.
 *
 * Both ends optional: with neither, the service answers for the last four
 * weeks, which is what the screen opens on. There is no `schoolId` here and
 * there never will be — the tenant is derived from the authenticated context,
 * and a reporting endpoint that accepted one would be the cleanest
 * cross-tenant read in the product.
 */
const rangeQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const range = validate({ query: rangeQuery });

/** The headline figures: did the trips run, did they finish cleanly, who moved. */
router.get(
  '/reports/overview',
  authorize(P.REPORTS_VIEW),
  range,
  asyncHandler(async (req, res) => ok(res, await reports.overview(contextFrom(req), req.query))),
);

/** Who travelled, day by day. Reads `TripStudent.serviceDate`. */
router.get(
  '/reports/attendance',
  authorize(P.REPORTS_VIEW),
  range,
  asyncHandler(async (req, res) => ok(res, await reports.attendance(contextFrom(req), req.query))),
);

/** How close to the timetable the buses left. Reads `Trip.delayMinutes`. */
router.get(
  '/reports/punctuality',
  authorize(P.REPORTS_VIEW),
  range,
  asyncHandler(async (req, res) => ok(res, await reports.punctuality(contextFrom(req), req.query))),
);

/** How full they ran. Reads `Trip.busCapacity`, never the bus's live capacity. */
router.get(
  '/reports/utilisation',
  authorize(P.REPORTS_VIEW),
  range,
  asyncHandler(async (req, res) => ok(res, await reports.utilisation(contextFrom(req), req.query))),
);

export default router;
