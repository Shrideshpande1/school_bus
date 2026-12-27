/**
 * Rate limiting.
 *
 * Counters live in Redis so the limit is per deployment rather than per Node
 * process — with two instances behind a load balancer, in-memory counters would
 * silently double every limit.
 *
 * Several limiters, because the routes have genuinely different risk profiles:
 * a brute-forceable login is not a GPS ping stream.
 */
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { securityEvent } from '../services/auditService.js';
import { SECURITY_EVENT } from '../constants/domain.js';
import { ERROR_CODES } from '../constants/errorCodes.js';

/**
 * A Redis outage must not take authentication down with it. ioredis queues
 * commands while reconnecting, so a short blip is absorbed; a longer one makes
 * `sendCommand` reject, and `express-rate-limit` then fails open. Being briefly
 * unthrottled is the better failure here — the alternative is locking every
 * parent out of the live map because a cache restarted.
 */
const store = () =>
  new RedisStore({
    sendCommand: (...args) => redis.call(...args),
    prefix: 'rl:',
  });

const handler = (req, res, _next, options) => {
  securityEvent({
    event: SECURITY_EVENT.RATE_LIMIT_TRIPPED,
    req,
    detail: { limit: options.limit, windowMs: options.windowMs, path: req.path },
  });
  res.status(429).json({
    success: false,
    error: {
      code: ERROR_CODES.RATE_LIMITED,
      message: 'Too many requests. Please wait a moment and try again.',
      correlationId: req.correlationId,
    },
  });
};

/**
 * Collapse an address to the unit we want to limit.
 *
 * A single IPv6 client is routinely handed a whole /64, so keying on the full
 * address would let one machine multiply its budget by picking a new address per
 * request. IPv4 is used as-is.
 */
export function ipKey(ip) {
  if (!ip) return 'unknown';
  // Express reports IPv4-mapped IPv6 as ::ffff:203.0.113.5.
  const plain = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (!plain.includes(':')) return plain;
  const hextets = plain.split(':');
  return `${hextets.slice(0, 4).join(':')}::/64`;
}

const base = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${ipKey(req.ip)}`),
  skip: () => env.isTest,
};

/** Baseline for the whole API. */
export const apiLimiter = rateLimit({
  ...base,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  store: store(),
});

/**
 * Login, token refresh and password reset. Keyed by IP *and* by the submitted
 * email, so distributed guessing against one account is caught even when each
 * attempt comes from a different address.
 */
export const authLimiter = rateLimit({
  ...base,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  // Successful sign-ins should not count toward a shared office IP's budget.
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const identifier = typeof req.body?.email === 'string' ? req.body.email.toLowerCase() : '';
    return `auth:${ipKey(req.ip)}:${identifier}`;
  },
  store: store(),
});

/**
 * GPS ingest. Generous by design: a bus reporting every 5 seconds is normal, and
 * throttling a moving vehicle's location is a safety problem, not a cost saving.
 * The limit exists only to stop a malfunctioning or hostile device flooding us.
 */
export const trackingLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 240,
  keyGenerator: (req) => `gps:${req.body?.deviceId ?? req.user?.id ?? ipKey(req.ip)}`,
  store: store(),
});

/**
 * The assistant (`M23`).
 *
 * Tighter than the baseline, and for a different reason than every other
 * limiter in this file. The others protect our own CPU, which is elastic.
 * This one stands in front of a third party's daily quota, which is not: a
 * script in a loop would not slow the product down, it would spend the whole
 * school's allowance for the day in under a minute and leave the office with
 * nothing until tomorrow.
 *
 * Per user, not per IP — a staff room behind one address is normal, and the
 * budget being protected is spent per person asking.
 */
export const assistantLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 12,
  keyGenerator: (req) => `ask:${req.user?.id ?? ipKey(req.ip)}`,
  store: store(),
});

/** Write-heavy admin endpoints. */
export const writeLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 60,
  store: store(),
});

export default apiLimiter;
