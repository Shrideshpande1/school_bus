/**
 * The assistant (`M23`).
 *
 *   POST /assistant/ask       ask a question
 *   GET  /assistant/status    what it can do, and whether the model is on
 *   GET  /assistant/history   this user's recent questions
 *
 * `requireTenant` on all three. A system administrator may use the assistant,
 * but only inside a school they have named — there is no cross-tenant question
 * here, and "how many buses are there" without a school would be a question
 * about the whole platform answered by a tool that assumes one tenant.
 *
 * `assistantLimiter` is in front of `ask` and not the other two. The limiter
 * exists to protect an external quota, and only `ask` can spend it.
 */
import { Router } from 'express';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { assistantLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { askBody, historyQuery } from '../../validators/assistantValidators.js';
import * as controller from '../../controllers/assistantController.js';

const router = Router();

const chain = [authenticate, resolveTenant, requireTenant, authorize(P.ASSISTANT_USE)];

router.post('/ask', ...chain, assistantLimiter, validate({ body: askBody }), controller.ask);

router.get('/status', ...chain, controller.status);

router.get('/history', ...chain, validate({ query: historyQuery }), controller.history);

export default router;
