/**
 * Redis connections.
 *
 * Redis holds live operational state — current bus location, device presence,
 * rate-limit counters — and backs BullMQ. It is deliberately not a system of
 * record: anything here can be lost without losing a boarding event or a trip.
 *
 * Three connections, because they have incompatible requirements:
 *   client      general purpose commands
 *   subscriber  a connection in subscribe mode cannot issue other commands
 *   bullmq      BullMQ requires maxRetriesPerRequest: null
 */
import Redis from 'ioredis';
import { env } from './env.js';
import { logger } from './logger.js';

const log = logger.child({ module: 'redis' });

const baseOptions = {
  lazyConnect: true,
  enableReadyCheck: true,
  retryStrategy: (times) => Math.min(times * 200, 5000),
  reconnectOnError: (err) => err.message.includes('READONLY'),
};

/**
 * How long boot waits for Redis to become ready.
 *
 * `docker compose up -d` returns before Redis accepts connections, so a few
 * seconds of ECONNREFUSED at startup is normal and must not be fatal. Past this
 * window Redis is genuinely absent, and we fail loudly rather than serve traffic
 * with no live GPS state and no job queue.
 */
const READY_TIMEOUT_MS = 30_000;

/**
 * Node reports a refused `localhost` connection as an AggregateError — one error
 * per address family — and an AggregateError's own `message` is empty. Logging
 * `err.message` therefore printed nothing at all for the most common failure
 * there is, so unwrap it and keep the addresses.
 */
const describeError = (err) => {
  if (!err) return 'unknown error';
  const causes = Array.isArray(err.errors) && err.errors.length ? err.errors : [err];
  const detail = [...new Set(causes.map((e) => e?.message || e?.code).filter(Boolean))].join('; ');
  return detail || err.code || err.name || 'unknown error';
};

/** Per-connection log state, so retries do not repeat themselves. */
const state = new WeakMap();

const attach = (conn, name) => {
  const s = { lastError: null, loggedError: null, closeLogged: false };
  state.set(conn, s);

  conn.on('ready', () => {
    s.loggedError = null;
    s.closeLogged = false;
    log.info({ connection: name }, 'Redis ready');
  });

  /*
   * ioredis retries every few hundred milliseconds. Logging every identical
   * ECONNREFUSED buries the one line that matters, so each distinct failure is
   * logged once and then stays quiet until it changes or the connection recovers.
   */
  conn.on('error', (err) => {
    s.lastError = describeError(err);
    if (s.loggedError === s.lastError) return;
    s.loggedError = s.lastError;
    log.error({ connection: name, err: s.lastError }, 'Redis error');
  });

  conn.on('close', () => {
    if (s.closeLogged) return;
    s.closeLogged = true;
    log.warn({ connection: name }, 'Redis connection closed');
  });

  return conn;
};

export const redis = attach(
  new Redis(env.REDIS_URL, { ...baseOptions, keyPrefix: `${env.REDIS_KEY_PREFIX}:` }),
  'client',
);

export const redisSubscriber = attach(
  new Redis(env.REDIS_URL, { ...baseOptions, keyPrefix: `${env.REDIS_KEY_PREFIX}:` }),
  'subscriber',
);

/**
 * BullMQ manages its own key namespace and requires blocking commands, so it
 * gets an unprefixed connection with retries disabled.
 */
export const bullConnection = attach(
  new Redis(env.REDIS_URL, { ...baseOptions, maxRetriesPerRequest: null }),
  'bullmq',
);

/**
 * Resolves when the connection is ready, rejects when the wait is hopeless.
 *
 * `connect()` cannot be awaited directly: its promise rejects on the first
 * refused attempt ("Connection is closed.") even though ioredis then goes on
 * retrying in the background under `retryStrategy`. Judging readiness by the
 * events instead is what lets a slow-starting Redis recover at boot.
 */
const waitForReady = (conn, name) =>
  new Promise((resolve, reject) => {
    if (conn.status === 'ready') {
      resolve(conn);
      return;
    }

    const fail = (why) =>
      reject(
        new Error(
          `Redis (${name}) at ${env.REDIS_URL} ${why}: ${state.get(conn)?.lastError ?? 'no response'}. ` +
            'Start the stack with: docker compose up -d',
        ),
      );

    const cleanup = () => {
      clearTimeout(timer);
      conn.off('ready', onReady);
      conn.off('end', onEnd);
    };
    const onReady = () => {
      cleanup();
      resolve(conn);
    };
    // `end` means ioredis has given up reconnecting; no timeout will save it.
    const onEnd = () => {
      cleanup();
      fail('closed and will not reconnect');
    };
    const timer = setTimeout(() => {
      cleanup();
      fail(`was not ready within ${READY_TIMEOUT_MS}ms`);
    }, READY_TIMEOUT_MS);

    conn.on('ready', onReady);
    conn.on('end', onEnd);

    if (conn.status === 'wait' || conn.status === 'end') {
      conn.connect().catch(() => {
        /* Reported through the `error` event; retries continue. */
      });
    }
  });

export async function connectRedis() {
  await Promise.all(
    [
      [redis, 'client'],
      [redisSubscriber, 'subscriber'],
      [bullConnection, 'bullmq'],
    ].map(([conn, name]) => waitForReady(conn, name)),
  );
  return redis;
}

export async function isRedisHealthy() {
  try {
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function disconnectRedis() {
  await Promise.allSettled([redis.quit(), redisSubscriber.quit(), bullConnection.quit()]);
  log.info('Redis disconnected');
}

/**
 * Key builders. Every Redis key in the application is constructed here so the
 * namespace stays greppable and no key is invented inline.
 * Note: `redis` applies REDIS_KEY_PREFIX automatically — these are the suffixes.
 */
export const keys = {
  busLocation: (busId) => `bus:${busId}:location`,
  busLocationHistoryMark: (busId) => `bus:${busId}:lastSample`,
  tripDevices: (tripId) => `trip:${tripId}:devices`,
  deviceSession: (deviceId) => `device:${deviceId}:session`,
  stopGeofenceState: (tripId, stopId) => `trip:${tripId}:stop:${stopId}:geofence`,
  deviationState: (tripId) => `trip:${tripId}:deviation`,
  staleState: (tripId) => `trip:${tripId}:stale`,
  loginAttempts: (identifier) => `login:attempts:${identifier}`,
  idempotency: (scope, key) => `idem:${scope}:${key}`,
};

export default redis;
