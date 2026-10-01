/**
 * Environment configuration.
 *
 * Every variable the application reads is declared here and validated once at
 * startup. If anything is missing or malformed the process exits immediately with
 * a readable report — a misconfigured deployment should never reach the point of
 * serving a request with, say, a blank JWT secret.
 *
 * Nothing outside this file reads `process.env`.
 */
import { z } from 'zod';

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'));

const int = (fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const csv = (fallback = []) =>
  z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .transform((list) => (list.length ? list : fallback));

/** Secrets must be long enough to be worth the name. */
const secret = z
  .string()
  .min(32, 'must be at least 32 characters — generate one with crypto.randomBytes(48)');

const schema = z.object({
  // APP
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(5000, { min: 1, max: 65535 }),
  API_PREFIX: z.string().startsWith('/').default('/api/v1'),
  CORS_ORIGINS: csv(['http://localhost:5173']),
  APP_URL: z.string().url().default('http://localhost:5173'),

  // DATABASE
  MONGODB_URI: z.string().min(1),
  MONGODB_TEST_URI: z.string().optional(),

  // REDIS
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  REDIS_KEY_PREFIX: z.string().default('schoolbus'),

  // AUTH
  JWT_ACCESS_SECRET: secret,
  JWT_REFRESH_SECRET: secret,
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: int(30, { min: 1, max: 365 }),
  REFRESH_COOKIE_NAME: z.string().default('sb_rt'),
  COOKIE_SECURE: bool(false),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional(),

  // GOOGLE — optional by design; absence disables the feature, it is not an error.
  GOOGLE_CLIENT_ID: z.string().optional(),

  // SECURITY
  RATE_LIMIT_WINDOW_MS: int(60_000, { min: 1000 }),
  RATE_LIMIT_MAX: int(300, { min: 1 }),
  AUTH_RATE_LIMIT_MAX: int(10, { min: 1 }),
  MAX_REQUEST_BODY: z.string().default('256kb'),
  LOGIN_MAX_ATTEMPTS: int(8, { min: 1 }),
  LOGIN_LOCK_MINUTES: int(15, { min: 1 }),
  /**
   * scrypt work factor as log2(N). 16 means ~64 MiB and a few hundred ms per
   * hash. Only the test suite lowers it; the cross-check below refuses a
   * weakened value anywhere else.
   */
  PASSWORD_SCRYPT_COST: int(16, { min: 12, max: 20 }),

  // LOGGING
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: bool(false),
  LOG_RETENTION_DAYS: int(90, { min: 1 }),

  // TRACKING
  GPS_PING_INTERVAL_SECONDS: int(5, { min: 1 }),
  GPS_HISTORY_SAMPLE_SECONDS: int(45, { min: 5 }),
  GPS_ACCURACY_THRESHOLD_METERS: int(75, { min: 1 }),
  GPS_STALE_WARNING_SECONDS: int(30, { min: 5 }),
  GPS_STALE_ALERT_SECONDS: int(120, { min: 5 }),
  GPS_STALE_CRITICAL_SECONDS: int(300, { min: 5 }),
  LIVE_LOCATION_TTL_SECONDS: int(900, { min: 60 }),
  ROUTE_CORRIDOR_METERS: int(150, { min: 20 }),
  ROUTE_DEVIATION_GRACE_SECONDS: int(180, { min: 10 }),
  DEFAULT_STOP_GEOFENCE_METERS: int(100, { min: 20 }),
  LOCATION_HISTORY_RETENTION_DAYS: int(30, { min: 1 }),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const report = parsed.error.issues
    .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
  // Deliberately console.error: the logger itself depends on this config.
  console.error(`\nInvalid environment configuration:\n${report}\n`);
  console.error('Copy .env.example to .env and fill in the missing values.\n');
  process.exit(1);
}

const raw = parsed.data;
const isTest = raw.NODE_ENV === 'test';

/**
 * Sanity checks that a schema cannot express — relationships between variables,
 * and production-only requirements.
 */
const crossChecks = [];

if (raw.GPS_HISTORY_SAMPLE_SECONDS <= raw.GPS_PING_INTERVAL_SECONDS) {
  crossChecks.push(
    'GPS_HISTORY_SAMPLE_SECONDS must be greater than GPS_PING_INTERVAL_SECONDS — ' +
      'persisting every GPS tick to MongoDB is explicitly forbidden (docs/REALTIME.md).',
  );
}
if (
  !(raw.GPS_STALE_WARNING_SECONDS < raw.GPS_STALE_ALERT_SECONDS &&
    raw.GPS_STALE_ALERT_SECONDS < raw.GPS_STALE_CRITICAL_SECONDS)
) {
  crossChecks.push(
    'GPS stale thresholds must escalate: WARNING < ALERT < CRITICAL.',
  );
}
if (raw.JWT_ACCESS_SECRET === raw.JWT_REFRESH_SECRET) {
  crossChecks.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ.');
}
/**
 * A lowered password KDF cost is a test-suite affordance. Outside the test
 * environment it would silently weaken every password in the database, so it is
 * refused rather than warned about.
 */
if (raw.PASSWORD_SCRYPT_COST < 16 && raw.NODE_ENV !== 'test') {
  crossChecks.push(
    `PASSWORD_SCRYPT_COST is ${raw.PASSWORD_SCRYPT_COST}, below the minimum of 16 outside tests.`,
  );
}
if (raw.NODE_ENV === 'production') {
  if (!raw.COOKIE_SECURE) {
    crossChecks.push('COOKIE_SECURE must be true in production.');
  }
  if (raw.LOG_PRETTY) {
    crossChecks.push('LOG_PRETTY must be false in production.');
  }
  if (/change-me/i.test(raw.JWT_ACCESS_SECRET) || /change-me/i.test(raw.JWT_REFRESH_SECRET)) {
    crossChecks.push('Development placeholder JWT secrets must not be used in production.');
  }
  if (raw.CORS_ORIGINS.some((o) => o.includes('localhost'))) {
    crossChecks.push('CORS_ORIGINS must not contain localhost in production.');
  }
}

if (crossChecks.length) {
  console.error(`\nInvalid environment configuration:\n${crossChecks.map((m) => `  ${m}`).join('\n')}\n`);
  process.exit(1);
}

export const env = Object.freeze({
  ...raw,

  isProduction: raw.NODE_ENV === 'production',
  isDevelopment: raw.NODE_ENV === 'development',
  isTest,

  /** Tests run against a separate database on the same cluster. */
  mongoUri: isTest ? (raw.MONGODB_TEST_URI ?? raw.MONGODB_URI) : raw.MONGODB_URI,

  /** Google sign-in is a feature, not a requirement. */
  googleEnabled: Boolean(raw.GOOGLE_CLIENT_ID),

  cookie: Object.freeze({
    name: raw.REFRESH_COOKIE_NAME,
    secure: raw.COOKIE_SECURE,
    sameSite: raw.COOKIE_SAMESITE,
    domain: raw.COOKIE_DOMAIN || undefined,
    maxAgeMs: raw.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  }),
});

export default env;
