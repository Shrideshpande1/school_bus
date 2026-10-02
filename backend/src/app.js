/**
 * Express application.
 *
 * The middleware order here is the one in docs/API.md, and the order matters:
 *
 *   request id -> security headers -> CORS -> body parsing -> sanitize
 *   -> rate limit -> routes (authenticate -> resolveTenant -> authorize
 *   -> validate -> controller) -> 404 -> centralized error handler
 *
 * Sanitization runs before anything reads the body. Rate limiting runs after
 * authentication is *available* so limits can be keyed per user rather than per
 * NAT'd school office IP. The error handler is last because it is the only
 * place a thrown value becomes a response.
 */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';

import { env } from './config/env.js';
import { requestContext } from './middleware/requestContext.js';
import { sanitize } from './middleware/sanitize.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { optionalAuthenticate, requirePasswordChange } from './middleware/authenticate.js';
import healthRoutes from './routes/health.routes.js';
import v1Routes from './routes/v1/index.js';

export function createApp() {
  const app = express();

  /**
   * Behind Nginx or a cloud load balancer, `req.ip` must come from
   * X-Forwarded-For or every client looks like the proxy — which would make
   * per-IP rate limiting and security logs useless. Trusting exactly one hop
   * rather than `true` stops a client spoofing its own address.
   */
  app.set('trust proxy', env.isProduction ? 1 : false);
  app.disable('x-powered-by');

  app.use(requestContext);

  app.use(
    helmet({
      // The API serves JSON, not pages; CSP belongs on the frontend's host.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
    }),
  );

  /**
   * Strict origin allowlist. `credentials: true` is required for the refresh
   * cookie, and a wildcard origin is forbidden alongside it — so the allowlist
   * is not optional.
   */
  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin and non-browser clients (curl, the GPS simulator) send no Origin.
        if (!origin) return callback(null, true);
        if (env.CORS_ORIGINS.includes(origin)) return callback(null, true);
        const err = new Error(`Origin ${origin} is not allowed.`);
        err.code = 'CORS_NOT_ALLOWED';
        return callback(err);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-correlation-id', 'x-school-id', 'x-client-event-id'],
      exposedHeaders: ['x-correlation-id'],
      maxAge: 86_400,
    }),
  );

  app.use(compression());
  app.use(express.json({ limit: env.MAX_REQUEST_BODY }));
  app.use(express.urlencoded({ extended: false, limit: env.MAX_REQUEST_BODY }));
  app.use(cookieParser());

  // Before any handler reads body, params or query.
  app.use(sanitize);

  // Unauthenticated: probes must work when the API is rate-limited or degraded.
  app.use(healthRoutes);

  /**
   * `optionalAuthenticate` runs before the limiter purely so the limiter can key
   * on a user id when one is available. It never rejects a request on its own.
   *
   * `requirePasswordChange` sits here, once, rather than on each router: an
   * account still on the password its administrator typed must reach nothing but
   * the change itself, and a per-router check is one somebody eventually forgets
   * to add. It is a no-op for everyone else.
   */
  app.use(
    env.API_PREFIX,
    optionalAuthenticate,
    requirePasswordChange,
    apiLimiter,
    v1Routes,
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
