/**
 * Error log persistence.
 *
 * Writes the structured record the System Admin error dashboard reads. Called
 * only from the centralized error handler, so there is exactly one place where
 * an error becomes a record.
 *
 * Expected client mistakes — a 404, a validation failure — are not persisted.
 * Recording every mistyped URL would bury the 500 that actually matters.
 */
import { ErrorLog } from '../models/ErrorLog.js';
import { logger } from '../config/logger.js';
import { safePayload } from '../utils/redact.js';
import { ERROR_CATEGORIES, ERROR_SEVERITY } from '../constants/errorCodes.js';
import { env } from '../config/env.js';

const log = logger.child({ module: 'errorLog' });

/** Client errors worth a response but not a record. */
const NOT_WORTH_PERSISTING = new Set([400, 401, 403, 404, 405, 409, 415, 422, 429]);

export function shouldPersist(status, { force = false } = {}) {
  if (force) return true;
  return !NOT_WORTH_PERSISTING.has(status);
}

/**
 * Persist one error.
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

  try {
    return await ErrorLog.create(doc);
  } catch (writeErr) {
    // The database may well be the thing that is broken. Fall back to stdout.
    log.error(
      { err: writeErr.message, originalError: doc.message, correlationId: doc.correlationId },
      'Failed to persist error log',
    );
    return null;
  }
}

export default { persistError, shouldPersist };
