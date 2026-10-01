/**
 * Auth routes.
 *
 * The only unauthenticated routes in the API, so each carries the stricter
 * `authLimiter`. Everything below `authenticate` requires a valid access token.
 */
import { Router } from 'express';
import * as authController from '../../controllers/authController.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import {
  loginSchema,
  googleLoginSchema,
  refreshSchema,
  logoutSchema,
  changePasswordSchema,
  sessionIdParam,
} from '../../validators/authValidators.js';

const router = Router();

/* Public --------------------------------------------------------------- */

// What the login screen needs before anyone has signed in.
router.get('/config', authController.authConfig);

router.post('/login', authLimiter, validate({ body: loginSchema }), authController.login);

router.post('/google', authLimiter, validate({ body: googleLoginSchema }), authController.loginWithGoogle);

// Rate-limited too: the refresh endpoint is where a stolen token gets tried.
router.post('/refresh', authLimiter, validate({ body: refreshSchema }), authController.refresh);

// Unauthenticated on purpose — an expired access token must still let you sign out.
router.post('/logout', validate({ body: logoutSchema }), authController.logout);

/* Authenticated -------------------------------------------------------- */

router.use(authenticate);

router.get('/me', authController.me);
router.post('/logout-all', authController.logoutAll);
router.get('/sessions', authController.listSessions);
router.delete('/sessions/:sessionId', validate({ params: sessionIdParam }), authController.revokeSession);
router.post('/change-password', validate({ body: changePasswordSchema }), authController.changePassword);

export default router;
