/**
 * Health and readiness.
 *
 * `/health` answers "is this process alive" — a liveness probe must not fail
 * because a dependency is down, or an orchestrator will restart a healthy
 * container and make an outage worse.
 *
 * `/ready` answers "can this process serve traffic" and does check dependencies,
 * so a load balancer stops routing to an instance that cannot reach MongoDB.
 *
 * Neither exposes versions, hostnames or connection strings (docs/DEPLOYMENT.md:
 * health must not expose secrets).
 */
import { Router } from 'express';
import { isDbHealthy } from '../config/db.js';
import { isRedisHealthy } from '../config/redis.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

const startedAt = Date.now();

router.get('/health', (_req, res) =>
  res.status(200).json({
    status: 'ok',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  }),
);

router.get(
  '/ready',
  asyncHandler(async (_req, res) => {
    const [database, cache] = await Promise.all([
      Promise.resolve(isDbHealthy()),
      isRedisHealthy(),
    ]);

    const ready = database && cache;

    return res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks: { database, cache },
      timestamp: new Date().toISOString(),
    });
  }),
);

export default router;
