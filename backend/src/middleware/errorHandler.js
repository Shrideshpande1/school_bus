/**
 * Centralized error handling.
 *
 * The last middleware in the chain, and the only place that turns a thrown value
 * into a response. Two rules govern it:
 *
 *   1. A deliberate AppError is safe to describe to the client.
 *   2. Anything else is a bug, and the client learns only a correlation ID.
 *
 * That second rule is what stops a Mongoose duplicate-key message — which quotes
 * the conflicting value — from being echoed back to whoever triggered it.
 */
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { AppError, isAppError } from '../errors/AppError.js';
import { ERROR_CODES, ERROR_CATEGORIES, ERROR_SEVERITY } from '../constants/errorCodes.js';
import { persistError, shouldPersist } from '../services/errorLogService.js';
import { elapsedMs } from './requestContext.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

/** 404 for unmatched routes, so they arrive as a normal AppError. */
export const notFoundHandler = (req, _res, next) =>
  next(new AppError(ERROR_CODES.NOT_FOUND, `No route matches ${req.method} ${req.path}.`));

/**
 * Translate well-known third-party errors into AppErrors. Anything not
 * recognised here falls through and is reported as an internal error.
 */
function normalize(err) {
  if (isAppError(err)) return err;

  if (err instanceof ZodError) {
    return new AppError(ERROR_CODES.VALIDATION_ERROR, 'The submitted data is not valid.', {
      details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      cause: err,
    });
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return new AppError(ERROR_CODES.VALIDATION_ERROR, 'The submitted data is not valid.', {
      details: Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })),
      cause: err,
    });
  }

  if (err instanceof mongoose.Error.CastError) {
    // Deliberately does not echo the value: it came from the client.
    return new AppError(ERROR_CODES.VALIDATION_ERROR, `Invalid value for ${err.path}.`, { cause: err });
  }

  // Duplicate key. The index name says which constraint, without quoting data.
  if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern ?? {}).join(', ') || 'value';
    return new AppError(ERROR_CODES.DUPLICATE_RESOURCE, `A record with that ${field} already exists.`, {
      details: { fields: Object.keys(err.keyPattern ?? {}) },
      cause: err,
    });
  }

  if (err instanceof mongoose.Error.DocumentNotFoundError) {
    return new AppError(ERROR_CODES.NOT_FOUND, 'Resource was not found.', { cause: err });
  }

  // Malformed JSON from body-parser.
  if (err?.type === 'entity.parse.failed') {
    return new AppError(ERROR_CODES.VALIDATION_ERROR, 'Request body is not valid JSON.', { cause: err });
  }
  if (err?.type === 'entity.too.large') {
    return new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'Request body is too large.', { cause: err });
  }

  // CORS rejection raised by the origin allowlist.
  if (err?.code === 'CORS_NOT_ALLOWED') {
    return new AppError(ERROR_CODES.FORBIDDEN, 'Origin not allowed.', {
      category: ERROR_CATEGORIES.SECURITY,
      cause: err,
    });
  }

  // Database unreachable: a dependency failure, not a bug in this request.
  if (err instanceof mongoose.Error.MongooseServerSelectionError || err?.name === 'MongoNetworkError') {
    return new AppError(ERROR_CODES.DEPENDENCY_FAILURE, 'A required service is unavailable.', {
      category: ERROR_CATEGORIES.DATABASE,
      severity: ERROR_SEVERITY.CRITICAL,
      cause: err,
    });
  }

  return null;
}

// Four parameters: that arity is how Express identifies an error handler.
export function errorHandler(err, req, res, next) {
  const normalized = normalize(err);
  const durationMs = elapsedMs(req);

  // An unrecognised throw is a bug: report a correlation ID and nothing else.
  const appError =
    normalized ??
    new AppError(ERROR_CODES.INTERNAL_ERROR, 'Something went wrong. Please try again.', {
      severity: ERROR_SEVERITY.HIGH,
      cause: err,
    });

  const status = appError.status;
  const log = req.log ?? logger;

  const logPayload = {
    code: appError.code,
    status,
    durationMs,
    category: appError.category,
    ...(appError.context ?? {}),
  };

  if (status >= 500) {
    log.error({ ...logPayload, err: { message: err?.message, stack: err?.stack } }, appError.message);
  } else if (status === 401 || status === 403 || status === 423) {
    log.warn(logPayload, appError.message);
  } else {
    log.info(logPayload, appError.message);
  }

  // Unexpected failures are persisted even at a 4xx status, because an
  // unrecognised throw is always worth investigating.
  if (shouldPersist(status, { force: !normalized })) {
    void persistError(err, req, {
      status,
      code: appError.code,
      category: appError.category,
      severity: appError.severity,
      durationMs,
    });
  }

  if (res.headersSent) return next(err);

  const body = {
    success: false,
    error: appError.toPublic(req.correlationId),
  };

  // Stack traces are a development affordance only — never in staging or production.
  if (env.isDevelopment && status >= 500) {
    body.error.debug = { message: err?.message, stack: err?.stack?.split('\n').slice(0, 12) };
  }

  return res.status(status).json(body);
}

export default errorHandler;
