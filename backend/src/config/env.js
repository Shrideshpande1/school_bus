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
  /**
   * How long a just-rotated refresh token still answers a replay.
   *
   * Two tabs restoring the same session present the same cookie at once: one
   * wins the rotation and the other arrives holding a token that is already
   * spent. That is a race, not a theft, and revoking the family for it signs
   * the user out of a site they are actively using. Theft replays the token
   * later than this, which is why detection still has teeth. 0 disables the
   * tolerance and restores strict single-use.
   */
  REFRESH_REUSE_GRACE_SECONDS: int(30, { min: 0, max: 300 }),
  REFRESH_COOKIE_NAME: z.string().default('sb_rt'),
  COOKIE_SECURE: bool(false),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional(),

  // GOOGLE — optional by design; absence disables the feature, it is not an error.
  GOOGLE_CLIENT_ID: z.string().optional(),

  /*
   * Server-side Google Maps key, for turning an address into a point
   * (`SC-30`).
   *
   * Separate from the browser's `VITE_GOOGLE_MAPS_API_KEY`, and it must be:
   * a key shipped to a browser is readable by anyone who views source, so it
   * is restricted by referrer and cannot be used for a server call. This one
   * stays here and is restricted by IP.
   *
   * Absent, geocoding is simply off. Addresses are still stored and a school
   * places the pin on a map by hand, which is the fallback a small town needs
   * anyway — no geocoder knows where the third lane behind the temple is.
   */
  GOOGLE_MAPS_SERVER_KEY: z.string().optional(),

  /*
   * WEB PUSH (`PL-11`) — optional on the same terms as Google above.
   *
   * Without a key pair the app boots, the inbox and the live socket work
   * exactly as they always have, and `pushService` declines every send. That is
   * deliberate: push is a second delivery channel for a notification that is
   * already stored and already shown in the app, so a deployment that has not
   * generated keys loses a convenience, not a message. Refusing to start would
   * take a school's whole transport system off the air over a nicety.
   *
   * Generate a pair with:
   *   node -e "console.log(require('web-push').generateVAPIDKeys())"
   *
   * The private key is a signing key. It never leaves the server, never
   * reaches a log line, and is never served to a client — `GET /push/key`
   * returns the public half only.
   */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /**
   * Who the push service should contact about this application, as a `mailto:`
   * or `https:` URL. The Web Push spec requires it in the signed JWT, and
   * Firefox's push endpoint rejects a subscription outright without one.
   */
  VAPID_SUBJECT: z.string().default('mailto:ops@schooltransport.example'),

  /*
   * ASSISTANT (`M23`) — optional on exactly the same terms as Google and
   * VAPID above. Blank disables the model, and the application still runs:
   * the deterministic resolver answers the question shapes it knows, the
   * planner is never reached, and the UI says the assistant is in its
   * reduced mode rather than pretending to be broken.
   *
   * Get a free key at https://aistudio.google.com/apikey
   *
   * Treat it as a secret. It is never logged, never sent to a client, and
   * `GET /api/v1/` reports only the boolean `assistant` flag derived below.
   */
  GEMINI_API_KEY: z.string().optional(),
  /**
   * The model to call.
   *
   * A variable rather than a constant, and this default has already been
   * wrong once: `gemini-2.5-flash` was the obvious choice and Google had
   * retired it for new keys, answering 404 with "no longer available to new
   * users". A model name baked into a service is a redeploy the day that
   * happens, which is why it is here.
   *
   * List what a key can actually serve:
   *   curl -H "x-goog-api-key: $GEMINI_API_KEY" \
   *     https://generativelanguage.googleapis.com/v1beta/models
   */
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  /** Milliseconds. A question nobody has answered in this long is a dead one. */
  GEMINI_TIMEOUT_MS: int(12_000, { min: 1000, max: 60_000 }),

  /**
   * Whether the composer may spend a second model call to narrate an answer.
   *
   *   auto    narrate only while the day's budget is above its floor
   *   never   templates only — the assistant costs nothing and still works
   *   always  narrate whenever the planner ran; for a paid key
   *
   * `auto` is the default because the free tier is small enough that the
   * difference between one call per question and two is the difference
   * between a working day and a dead one by eleven o'clock.
   */
  ASSISTANT_NARRATE: z.enum(['auto', 'never', 'always']).default('auto'),
  /**
   * Model calls allowed per day, across the whole deployment.
   *
   * Defaults low on purpose. Google does not publish a fixed free-tier table
   * and sets it per project; recent readings for flash models are around 250
   * requests a day and some projects see far less. Set this to *your* real
   * ceiling from AI Studio — it is a budget we enforce ourselves so that the
   * failure is a graceful fall back to the resolver rather than a 429 from
   * Google in front of a user.
   */
  ASSISTANT_DAILY_MODEL_CALLS: int(200, { min: 0 }),
  /** Model calls one school may spend per day. Stops one tenant eating it all. */
  ASSISTANT_SCHOOL_DAILY_MODEL_CALLS: int(60, { min: 0 }),
  /** Below this share of the daily budget remaining, `auto` stops narrating. */
  ASSISTANT_NARRATE_FLOOR_RATIO: z.coerce.number().min(0).max(1).default(0.35),
  /** How long an answered question is kept for audit and for the history pane. */
  ASSISTANT_THREAD_RETENTION_DAYS: int(30, { min: 1, max: 365 }),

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

  /**
   * Run the queue workers inside the API process, in production.
   *
   * Production splits them on purpose: a notification fan-out — one
   * announcement, three hundred parents, three hundred push sends — competes
   * with request handling for the same event loop, and at a hundred schools
   * that is a product that stalls whenever somebody posts a notice.
   *
   * At one school it is milliseconds nobody can perceive, and the split costs
   * a second always-on instance that a small deployment has no other use for.
   * Without it nothing is delivered at all: `notify` only queues, so the jobs
   * pile up in Redis and parents are told nothing — which is a worse failure
   * than a few slow requests, and a silent one.
   *
   * So this is an explicit, reversible trade rather than a default. Turning
   * it off again and adding the worker service is a configuration change, not
   * a code change.
   */
  RUN_WORKERS_IN_PROCESS: bool(false),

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

  // FILES (`PL-27`)
  /**
   * Where uploaded files are kept.
   *
   * `disk` in development and in tests; `s3` in production, behind the same
   * seam. The provider is chosen here rather than sniffed at the call site so
   * that a deployment misconfigured to write a child's medical form to a
   * developer's laptop fails at startup instead of at upload.
   *
   * `none` is the third option, and it is deliberate rather than a fallback: a
   * deployment with no object storage yet runs with file upload and download
   * switched off, and says so on every attempt. It exists because the
   * alternative people reach for — `disk` on an ephemeral container — loses a
   * child's medical form silently on the next restart, and a feature that is
   * visibly unavailable is safer than one that appears to work.
   */
  STORAGE_DRIVER: z.enum(['disk', 's3', 'none']).default('disk'),
  STORAGE_DISK_ROOT: z.string().default('./var/uploads'),
  STORAGE_S3_BUCKET: z.string().optional(),
  STORAGE_S3_REGION: z.string().optional(),
  STORAGE_S3_ENDPOINT: z.string().optional(),
  /** Megabytes. A scanned licence is ~2MB; a circular PDF rarely more than 10. */
  UPLOAD_MAX_MB: int(15, { min: 1, max: 100 }),
  /** How long a signed download link stays good for. Minutes. */
  DOWNLOAD_URL_TTL_MINUTES: int(10, { min: 1, max: 1440 }),
  /**
   * Refuse to serve a file that has not been scanned.
   *
   * Off in development, where there is no scanner, and expected on in
   * production. The hook exists either way so turning it on is configuration
   * rather than a code change.
   */
  UPLOAD_REQUIRE_SCAN: bool(false),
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
 * Half a VAPID pair is not a configuration, it is a typo.
 *
 * Neither key set means push is off, which is supported. One key set means
 * somebody intended push and got it wrong, and the failure would otherwise be
 * silent and deferred: the browser would subscribe against a public key the
 * server cannot sign for, every send would be rejected by the push service,
 * and the only symptom would be parents quietly not receiving anything.
 */
if (Boolean(raw.VAPID_PUBLIC_KEY) !== Boolean(raw.VAPID_PRIVATE_KEY)) {
  crossChecks.push(
    'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together, or both left unset to disable web push.',
  );
}
/**
 * A per-school budget above the platform's own is a typo, not a policy.
 *
 * It would read as "each school may spend 60" while the first school to ask
 * 200 questions silently exhausts every other school's share. Caught here
 * rather than discovered as a second tenant's assistant going quiet.
 */
if (raw.ASSISTANT_SCHOOL_DAILY_MODEL_CALLS > raw.ASSISTANT_DAILY_MODEL_CALLS) {
  crossChecks.push(
    'ASSISTANT_SCHOOL_DAILY_MODEL_CALLS must not exceed ASSISTANT_DAILY_MODEL_CALLS.',
  );
}

/** An s3 driver with no bucket would fail at the first upload, not at boot. */
if (raw.STORAGE_DRIVER === 's3' && !(raw.STORAGE_S3_BUCKET && raw.STORAGE_S3_REGION)) {
  crossChecks.push('STORAGE_DRIVER=s3 requires STORAGE_S3_BUCKET and STORAGE_S3_REGION.');
}
/**
 * Writing uploads to a local disk in production means they vanish with the
 * container and are invisible to every other instance. A child's medical form
 * is not something to discover that about later.
 */
if (raw.NODE_ENV === 'production' && raw.STORAGE_DRIVER === 'disk') {
  crossChecks.push(
    'STORAGE_DRIVER=disk is not usable in production — set s3, or none to run with file storage disabled.',
  );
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

  /** Nor is web push. Resolved once; nothing downstream tests the keys itself. */
  pushEnabled: Boolean(raw.VAPID_PUBLIC_KEY && raw.VAPID_PRIVATE_KEY),

  /** Nor is geocoding: without a key, a point is placed by hand on a map. */
  geocodingEnabled: Boolean(raw.GOOGLE_MAPS_SERVER_KEY),

  /**
   * The assistant, resolved once (`M23`).
   *
   * `enabled` is always true — the resolver needs nothing. `modelEnabled` is
   * the one that depends on a key, and it is the only thing any caller tests.
   */
  assistant: Object.freeze({
    enabled: true,
    modelEnabled: Boolean(raw.GEMINI_API_KEY),
    apiKey: raw.GEMINI_API_KEY,
    model: raw.GEMINI_MODEL,
    timeoutMs: raw.GEMINI_TIMEOUT_MS,
    narrate: raw.ASSISTANT_NARRATE,
    dailyCalls: raw.ASSISTANT_DAILY_MODEL_CALLS,
    schoolDailyCalls: raw.ASSISTANT_SCHOOL_DAILY_MODEL_CALLS,
    narrateFloorRatio: raw.ASSISTANT_NARRATE_FLOOR_RATIO,
    retentionDays: raw.ASSISTANT_THREAD_RETENTION_DAYS,
  }),

  /** Resolved once: everything downstream asks the seam, not the variable. */
  storage: Object.freeze({
    driver: raw.STORAGE_DRIVER,
    /** False when the deployment has no object storage; callers refuse early. */
    enabled: raw.STORAGE_DRIVER !== 'none',
    diskRoot: raw.STORAGE_DISK_ROOT,
    bucket: raw.STORAGE_S3_BUCKET,
    region: raw.STORAGE_S3_REGION,
    endpoint: raw.STORAGE_S3_ENDPOINT,
    maxBytes: raw.UPLOAD_MAX_MB * 1024 * 1024,
    downloadTtlMs: raw.DOWNLOAD_URL_TTL_MINUTES * 60 * 1000,
    requireScan: raw.UPLOAD_REQUIRE_SCAN,
  }),

  cookie: Object.freeze({
    name: raw.REFRESH_COOKIE_NAME,
    secure: raw.COOKIE_SECURE,
    sameSite: raw.COOKIE_SAMESITE,
    domain: raw.COOKIE_DOMAIN || undefined,
    maxAgeMs: raw.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  }),
});

export default env;
