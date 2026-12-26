/**
 * Error log persistence and grouping.
 *
 * Writes the structured record the System Admin error dashboard reads. Called
 * from the centralized error handler and from the client-error endpoint, so
 * there are exactly two doors into this collection and both are in this file.
 *
 * Two things were wrong with it before `SA-07`, and they were the same thing
 * twice over.
 *
 * **It dropped every 4xx.** The reasoning was sound as far as it went — nobody
 * wants a row per mistyped URL — but applied to the whole 4xx range it threw
 * away the errors users actually hit. A client build that sends a field the
 * server rejects, a role that has been given a button it cannot use, a mobile
 * app retrying a transition the state machine forbids: all 4xx, all invisible,
 * all reported to us weeks later by a school on the phone. See `DROPPED` below
 * for what is still not worth a row and why each one is on that list.
 *
 * **It wrote one row per occurrence.** That is what made the volume argument
 * feel decisive: a bad deploy at 07:40 wrote the same stack ten thousand times
 * and buried every other fault in the product under it. Occurrences now fold
 * onto one group keyed by `fingerprint`, so a burst costs one row and one
 * counter — which is why admitting the 4xx above is affordable at all. The two
 * halves of this milestone only make sense together.
 */
import { createHash } from 'node:crypto';
import { ErrorLog } from '../models/ErrorLog.js';
import { logger } from '../config/logger.js';
import { safePayload, scrubText } from '../utils/redact.js';
import { errorReference } from '../utils/publicId.js';
import { ERROR_CATEGORIES, ERROR_SEVERITY } from '../constants/errorCodes.js';
import { env } from '../config/env.js';

const log = logger.child({ module: 'errorLog' });

/* -------------------------------------------------------------------------- */
/* What is worth a row                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The statuses that are still not worth a record, each for its own reason.
 * Everything else — including 400, 403, 409, 415, 422 and every 5xx — is kept.
 *
 * - **401** is protocol traffic, not a fault. An access token lives fifteen
 *   minutes; every tab in every browser collects a 401 and refreshes through
 *   it, and that is the design working. A forged or malformed token is already
 *   a `SecurityLog` row, which is the collection that answers questions about
 *   it.
 * - **402** is a lapsed subscription hitting the write gate. It is a business
 *   state that persists for days by design, the billing plane tracks it, and
 *   the school is not going to be surprised by it.
 * - **404** is the one the original rule was really written for. A stale
 *   bookmark, a link in a two-year-old email, a scanner walking the URL space.
 *   A resource that is genuinely missing when the application asked for it
 *   shows up as the 409 or the 500 next to it.
 * - **423** is a locked account, which is the lockout working. `SecurityLog`
 *   holds the attempts that caused it.
 * - **429** never reaches here — the rate limiter answers from its own handler
 *   — and is listed so that nobody adds it later thinking it was an oversight.
 *
 * `force` overrides all of it. An unrecognised throw is a bug whatever status
 * it ended up wearing, and the error handler sets it for exactly that case.
 */
const DROPPED = new Set([401, 402, 404, 423, 429]);

export function shouldPersist(status, { force = false } = {}) {
  if (force) return true;
  return !DROPPED.has(status);
}

/* -------------------------------------------------------------------------- */
/* Fingerprinting                                                             */
/* -------------------------------------------------------------------------- */

/*
 * A fingerprint answers one question: are these two occurrences the same
 * problem? It is built from the code, the route *pattern* and the message with
 * its identifiers normalised away.
 *
 * What is deliberately not in it matters more than what is. Not the
 * correlation ID — unique per request, so fingerprinting on it would group
 * nothing. Not the user, the school or the IP — "every tenant is hitting this"
 * is the finding, and splitting the group by tenant hides it. Not the raw
 * endpoint, because `/students/652f…` and `/students/653a…` are one fault.
 * Not the stack, because a minified frontend stack changes with every build
 * while the bug does not.
 */

const EMAIL = /[^\s@/]+@[^\s@/]+\.[a-z]{2,}/gi;
const OBJECT_ID = /\b[0-9a-f]{24}\b/gi;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** The product's own public identifiers: `TRIP-4K2P9Q`, `ERR-7F3K9QM2XT`. */
const PUBLIC_ID = /\b[A-Z]{2,5}(?:-[A-Z])?-[0-9A-Z]{4,12}(?:-\d{4})?\b/g;
const NUMBER = /\d+/g;

/** Order matters: the broad shapes would eat the specific ones. */
const normalizeIdentifiers = (text) =>
  text
    .replace(EMAIL, ':email')
    .replace(UUID, ':uuid')
    .replace(OBJECT_ID, ':id')
    .replace(PUBLIC_ID, ':ref')
    .replace(NUMBER, ':n');

/**
 * Collapse a concrete URL to the shape a router would have matched.
 *
 * Only used when Express could not give us `req.route.path` — an error thrown
 * by middleware before the route matched, or a client-reported path, has no
 * pattern attached to it.
 */
export const normalizePath = (path) =>
  String(path ?? '')
    .split('?')[0]
    .split('/')
    .map((segment) => (segment ? normalizeIdentifiers(segment) : segment))
    .join('/')
    .slice(0, 300);

/**
 * Strip a message down to its invariant part.
 *
 * Lowercased because "Bus not found" and "bus not found" are one fault told
 * twice, and whitespace-collapsed because a stack-derived message can arrive
 * wrapped.
 */
export const normalizeMessage = (message) =>
  normalizeIdentifiers(String(message ?? '').toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);

/**
 * @param {object} parts
 * @returns {string} 32 hex characters — short enough to read in a URL, wide
 *   enough that a collision is not a thing that happens.
 */
export function fingerprintOf({ code, statusCode, method, routePattern, endpoint, message }) {
  const where = normalizePath(routePattern || endpoint || '');
  const material = [
    code || `HTTP_${statusCode ?? 'UNKNOWN'}`,
    method ?? '',
    where,
    normalizeMessage(message),
  ].join('|');

  return createHash('sha1').update(material).digest('hex').slice(0, 32);
}

/* -------------------------------------------------------------------------- */
/* The group upsert                                                           */
/* -------------------------------------------------------------------------- */

/** Mongo rejects an update that sets a field to `undefined`; drop them first. */
const defined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/**
 * Fold one occurrence into its open group, creating the group if this is the
 * first.
 *
 * The write is a single upsert on `{ fingerprint, resolvedAt: null }`, so the
 * read and the write cannot be interleaved by a second request — which is the
 * failure mode this file would otherwise have under exactly the load that makes
 * grouping worth having. `$set` carries the newest sample, `$inc` the counter,
 * and `$setOnInsert` the two things that must describe the *first* occurrence
 * and never move afterwards.
 *
 * @param {object} doc fully built, already redacted
 * @returns {Promise<object|null>} the group, or null if the write failed
 */
async function recordOccurrence(doc) {
  const { fingerprint, ...sample } = doc;
  const at = sample.occurredAt ?? new Date();

  const update = {
    $setOnInsert: { errorId: errorReference(), fingerprint, firstSeenAt: at },
    $set: defined({ ...sample, lastSeenAt: at, occurredAt: at }),
    $inc: { count: 1 },
  };

  const run = () =>
    ErrorLog.findOneAndUpdate({ fingerprint, resolvedAt: null }, update, {
      upsert: true,
      new: true,
      // Defaults belong on the group, not on each occurrence that joins it.
      setDefaultsOnInsert: true,
    }).lean();

  try {
    return await run();
  } catch (err) {
    /*
     * Two occurrences of a brand-new fault arriving together: both upserts
     * miss, both try to insert, and the unique partial index on
     * `{ fingerprint, resolvedAt: null }` rejects the loser. Retrying finds
     * the winner's document and increments it, which is the correct outcome —
     * so this is a race resolved, not an error to report.
     */
    if (err?.code === 11000) {
      try {
        return await run();
      } catch {
        /* fall through to the report below */
      }
    }

    // The database may well be the thing that is broken. Fall back to stdout.
    log.error(
      { err: err.message, originalError: doc.message, correlationId: doc.correlationId },
      'Failed to persist error log',
    );
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* From a failed request                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Persist one error raised while serving a request.
 *
 * @param {Error}  err
 * @param {object} req
 * @param {object} meta
 * @param {number} meta.status
 * @param {string} [meta.code]
 * @param {string} [meta.category]
 * @param {string} [meta.severity]
 * @param {number} [meta.durationMs]
 */
export async function persistError(err, req, meta = {}) {
  const status = meta.status ?? 500;

  const doc = {
    correlationId: req?.correlationId,
    environment: env.NODE_ENV,
    severity: meta.severity ?? (status >= 500 ? ERROR_SEVERITY.HIGH : ERROR_SEVERITY.MEDIUM),
    category: meta.category ?? ERROR_CATEGORIES.API,
    code: meta.code,

    userId: req?.user?.id ?? null,
    userName: req?.user?.fullName,
    role: req?.user?.role,

    schoolId: req?.tenant?.schoolId ?? req?.user?.schoolId ?? null,
    schoolName: req?.tenant?.schoolName,

    method: req?.method,
    endpoint: req?.originalUrl?.split('?')[0]?.slice(0, 300),
    // `route.path` is the pattern ('/:busId'), which groups like errors together.
    routePattern: req?.route?.path ? `${req.baseUrl ?? ''}${req.route.path}`.slice(0, 300) : undefined,
    statusCode: status,

    message: String(err?.message ?? 'Unknown error').slice(0, 2000),
    stack: err?.stack?.slice(0, 20000),
    causeMessage: err?.cause?.message?.slice(0, 2000),

    module: meta.module,
    controller: meta.controller,
    service: meta.service,

    safeParams: safePayload(req?.params),
    safeQuery: safePayload(req?.query),
    safeBody: safePayload(req?.body),

    ip: req?.ip,
    userAgent: req?.get?.('user-agent')?.slice(0, 400),
    referrer: req?.get?.('referer')?.slice(0, 500),

    durationMs: meta.durationMs,
    occurredAt: new Date(),
  };

  return recordOccurrence({ ...doc, fingerprint: fingerprintOf(doc) });
}

/* -------------------------------------------------------------------------- */
/* From the browser                                                           */
/* -------------------------------------------------------------------------- */

/**
 * `code` for a browser crash.
 *
 * Not in `ERROR_CODES`: that enum is the contract clients branch on, every
 * member maps to an HTTP status, and this is never thrown and never returned.
 * Putting it there would mean inventing a status for a thing that has none.
 */
export const CLIENT_ERROR_CODE = 'CLIENT_ERROR';

/**
 * How many distinct browser crashes may open a group in an hour before the
 * rest are folded into one.
 *
 * `POST /client-errors` is unauthenticated (see the route for why), so the
 * fingerprint is partly attacker-controlled: vary the message and every report
 * is a "new" fault. Rate limiting bounds the requests; this bounds the *rows*,
 * which is the thing an operator actually looks at. Fifty distinct frontend
 * crashes in an hour is already a catastrophe — past that the screen is not
 * telling anyone anything a single row would not.
 */
const CLIENT_GROUP_CEILING = 50;
const CLIENT_GROUP_WINDOW_MS = 3_600_000;
const CLIENT_OVERFLOW_FINGERPRINT = 'client-error-overflow';

/**
 * Record a crash the browser reported about itself.
 *
 * Everything in `report` came from an untrusted client, so nothing is stored
 * raw: the strings are scrubbed for credential shapes and capped, and no object
 * from the payload reaches the document at all. Identity is taken from the
 * authenticated principal when there is one and from nowhere else — a report
 * naming its own school would be a tenancy hole wearing a telemetry hat.
 *
 * @param {object} report validated by the route
 * @param {object} req
 * @returns {Promise<{errorId: string|null}>}
 */
export async function recordClientError(report = {}, req) {
  const detail = scrubText(report.message, 500) ?? 'Unhandled client error';
  const name = scrubText(report.name, 60);
  // `TypeError: x.map is not a function` reads as one sentence and groups as one.
  const message = name && !detail.startsWith(name) ? `${name}: ${detail}` : detail;
  const path = normalizePath(scrubText(report.path, 300) ?? '');

  const doc = {
    correlationId: req?.correlationId,
    environment: env.NODE_ENV,
    /*
     * Fixed at MEDIUM, and not taken from the payload.
     *
     * The platform summary alarms on unresolved HIGH and CRITICAL. An endpoint
     * anyone can reach must not be able to raise that alarm, or the first
     * person to notice gets to decide what wakes an operator at night. A
     * white screen is real and worth triaging; it is not worth being told it
     * is critical by the thing that crashed.
     */
    severity: ERROR_SEVERITY.MEDIUM,
    category: ERROR_CATEGORIES.CLIENT,
    code: CLIENT_ERROR_CODE,

    userId: req?.user?.id ?? null,
    userName: req?.user?.fullName,
    role: req?.user?.role,
    schoolId: req?.user?.schoolId ?? null,

    // The in-app route that was open, not an API endpoint. There is no method
    // and no status: nothing on the server failed.
    endpoint: scrubText(report.path, 300),
    routePattern: path,

    message,
    stack: scrubText(report.stack, 4000),
    componentStack: scrubText(report.componentStack, 4000),

    ip: req?.ip,
    userAgent: req?.get?.('user-agent')?.slice(0, 400),
    referrer: req?.get?.('referer')?.slice(0, 500),

    occurredAt: new Date(),
  };

  const group = (await wouldOpenTooManyGroups(doc))
    ? await recordOccurrence({
        ...doc,
        fingerprint: CLIENT_OVERFLOW_FINGERPRINT,
        message: 'Further distinct client errors this hour (grouping ceiling reached)',
        // The sample is dropped with the group: past the ceiling these are far
        // more likely to be noise aimed at the screen than a crash to read.
        stack: undefined,
        componentStack: undefined,
      })
    : await recordOccurrence({ ...doc, fingerprint: fingerprintOf(doc) });

  return { errorId: group?.errorId ?? null };
}

/** True when this report would open a *new* group and the hour's ceiling is reached. */
async function wouldOpenTooManyGroups(doc) {
  try {
    if (await ErrorLog.exists({ fingerprint: fingerprintOf(doc), resolvedAt: null })) return false;

    const openThisHour = await ErrorLog.countDocuments({
      category: ERROR_CATEGORIES.CLIENT,
      resolvedAt: null,
      firstSeenAt: { $gte: new Date(Date.now() - CLIENT_GROUP_WINDOW_MS) },
    });

    return openThisHour >= CLIENT_GROUP_CEILING;
  } catch {
    // The ceiling is a safeguard, not a precondition. If the count cannot be
    // taken, recording the crash still beats losing it.
    return false;
  }
}

export default { persistError, shouldPersist, recordClientError, fingerprintOf };
