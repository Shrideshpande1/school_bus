/**
 * Application errors.
 *
 * Anything thrown deliberately by a service is an AppError. The error handler
 * trusts an AppError enough to show its message to the client; every other
 * thrown value is treated as an unexpected failure, logged with a stack and
 * reported to the client only as a correlation ID.
 *
 * That split is the whole point: it is what guarantees an internal database
 * message can never leak through to a parent's browser.
 */
import { ERROR_CODES, ERROR_STATUS, CODE_CATEGORY, ERROR_CATEGORIES, ERROR_SEVERITY } from '../constants/errorCodes.js';

export class AppError extends Error {
  /**
   * @param {string} code    one of ERROR_CODES
   * @param {string} message human-readable, safe to show to the client
   * @param {object} [options]
   * @param {number} [options.status]    override the code's default HTTP status
   * @param {*}      [options.details]   structured detail, e.g. validation issues
   * @param {string} [options.category]  overrides the code's default category
   * @param {string} [options.severity]
   * @param {Error}  [options.cause]     the underlying error, never sent to clients
   * @param {object} [options.context]   extra fields for the log line only
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'AppError';
    this.code = ERROR_CODES[code] ? code : ERROR_CODES.INTERNAL_ERROR;
    this.status = options.status ?? ERROR_STATUS[this.code] ?? 500;
    this.details = options.details;
    this.category = options.category ?? CODE_CATEGORY[this.code] ?? ERROR_CATEGORIES.API;
    this.severity = options.severity ?? defaultSeverity(this.status);
    this.context = options.context;
    // Marks this as a deliberate, client-safe failure.
    this.isOperational = true;
    if (options.cause) this.cause = options.cause;
    Error.captureStackTrace?.(this, AppError);
  }

  /** Client-facing shape. Deliberately omits stack, cause and context. */
  toPublic(correlationId) {
    return {
      code: this.code,
      message: this.message,
      correlationId,
      ...(this.details === undefined ? {} : { details: this.details }),
    };
  }
}

const defaultSeverity = (status) => {
  if (status >= 500) return ERROR_SEVERITY.HIGH;
  if (status === 401 || status === 403 || status === 423) return ERROR_SEVERITY.MEDIUM;
  return ERROR_SEVERITY.LOW;
};

/* -------------------------------------------------------------------------- */
/* Shorthand constructors                                                     */
/* -------------------------------------------------------------------------- */

export const authRequired = (message = 'Authentication is required.') =>
  new AppError(ERROR_CODES.AUTH_REQUIRED, message);

export const invalidCredentials = (message = 'Email or password is incorrect.') =>
  new AppError(ERROR_CODES.INVALID_CREDENTIALS, message);

export const forbidden = (message = 'You do not have permission to do that.', details) =>
  new AppError(ERROR_CODES.FORBIDDEN, message, { details });

/**
 * A cross-tenant access attempt. The message is deliberately vague — telling the
 * caller that the resource exists in another school is itself a disclosure.
 */
export const tenantMismatch = (context) =>
  new AppError(ERROR_CODES.TENANT_MISMATCH, 'Resource not available for this account.', {
    severity: ERROR_SEVERITY.HIGH,
    context,
  });

export const relationshipRequired = (message = 'This record is not linked to your account.') =>
  new AppError(ERROR_CODES.RELATIONSHIP_REQUIRED, message);

export const validationError = (details, message = 'The submitted data is not valid.') =>
  new AppError(ERROR_CODES.VALIDATION_ERROR, message, { details });

export const notFound = (resource = 'Resource') =>
  new AppError(ERROR_CODES.NOT_FOUND, `${resource} was not found.`);

export const conflict = (message, code = ERROR_CODES.CONFLICT, details) =>
  new AppError(code, message, { details });

export const duplicateResource = (message = 'That record already exists.', details) =>
  new AppError(ERROR_CODES.DUPLICATE_RESOURCE, message, { details });

export const internalError = (message = 'Something went wrong.', cause) =>
  new AppError(ERROR_CODES.INTERNAL_ERROR, message, { cause, severity: ERROR_SEVERITY.HIGH });

export const serviceUnavailable = (message = 'A required service is unavailable.', cause) =>
  new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, message, { cause, severity: ERROR_SEVERITY.HIGH });

/* -------------------------------------------------------------------------- */
/* Transport domain                                                           */
/* -------------------------------------------------------------------------- */

export const invalidTripTransition = (from, to) =>
  new AppError(
    ERROR_CODES.INVALID_TRIP_TRANSITION,
    `A trip cannot move from ${from} to ${to}.`,
    { details: { from, to } },
  );

export const tripNotActive = (status) =>
  new AppError(ERROR_CODES.TRIP_NOT_ACTIVE, 'This trip is not currently running.', {
    details: { status },
  });

export const studentNotAssigned = () =>
  new AppError(
    ERROR_CODES.STUDENT_NOT_ASSIGNED,
    'This student is not on the manifest for this trip.',
  );

export const capacityExceeded = (capacity) =>
  new AppError(
    ERROR_CODES.CAPACITY_EXCEEDED,
    `The bus is at its capacity of ${capacity} students.`,
    { details: { capacity } },
  );

/**
 * Raised when a trip would complete with students still marked ONBOARD.
 * docs/WORKFLOWS.md §6: this must block, never warn-and-continue.
 */
export const reconciliationIncomplete = (details) =>
  new AppError(
    ERROR_CODES.RECONCILIATION_INCOMPLETE,
    'Students are still marked as on board. The trip cannot be completed until every student is accounted for.',
    { details, severity: ERROR_SEVERITY.CRITICAL },
  );

export const noActiveAssignment = () =>
  new AppError(
    ERROR_CODES.NO_ACTIVE_ASSIGNMENT,
    'You do not have an active assignment for this trip.',
  );

export const deviceRevoked = () =>
  new AppError(ERROR_CODES.DEVICE_REVOKED, 'This device has been revoked.', {
    severity: ERROR_SEVERITY.HIGH,
  });

export const isAppError = (err) => err instanceof AppError || err?.isOperational === true;

export default AppError;
