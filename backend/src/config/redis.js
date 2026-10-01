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

const attach = (conn, name) => {
  conn.on('ready', () => log.info({ connection: name }, 'Redis ready'));
  conn.on('error', (err) => log.error({ connection: name, err: err.message }, 'Redis error'));
  conn.on('close', () => log.warn({ connection: name }, 'Redis connection closed'));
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

export async function connectRedis() {
  await Promise.all(
    [redis, redisSubscriber, bullConnection].map((c) =>
      c.status === 'end' || c.status === 'wait' ? c.connect() : Promise.resolve(),
    ),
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
