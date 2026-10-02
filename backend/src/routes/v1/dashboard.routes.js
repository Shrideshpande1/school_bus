/**
 * Dashboard route.
 *
 * One endpoint rather than eight: this screen is open all morning and refreshes
 * itself, and eight parallel requests from every admin tab is a self-inflicted
 * load problem.
 */
import { Router } from 'express';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok } from '../../utils/response.js';
import * as dashboardService from '../../services/dashboardService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

router.get(
  '/dashboard/operations',
  authorize(P.TRIP_VIEW),
  asyncHandler(async (req, res) =>
    // The principal is passed through so the fleet section is scoped — a
    // contractor administrator sees their own buses, not the school's.
    ok(res, await dashboardService.operationsSummary(contextFrom(req), req.user)),
  ),
);

export default router;
