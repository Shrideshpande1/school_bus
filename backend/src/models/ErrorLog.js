/**
 * Error log — something went wrong.
 *
 * docs/ERROR_LOGGING.md treats platform observability as part of the product,
 * not as plumbing: a school calls support saying the bus screen broke at 7:42,
 * and the System Admin error dashboard has to answer that from one correlation ID.
 *
 * Every field that could carry a credential passes through `redact()` before it
 * reaches this collection. The stack trace is stored but never served to a
 * normal client — it is for the platform operator alone.
 */
import mongoose from 'mongoose';
import { ERROR_CATEGORIES, ERROR_SEVERITY } from '../constants/errorCodes.js';
import { errorReference } from '../utils/publicId.js';

const { Schema } = mongoose;

const errorLogSchema = new Schema(
  {
    /** Quotable by a human: 'ERR-7F3K9QM2XT'. */
    errorId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => errorReference(),
    },

    /** Ties this error to the request and to every log line it produced. */
    correlationId: { type: String, maxlength: 64, index: true },

    environment: { type: String, maxlength: 20 },

    severity: {
      type: String,
      enum: Object.values(ERROR_SEVERITY),
      default: ERROR_SEVERITY.MEDIUM,
      index: true,
    },
    category: {
      type: String,
      enum: Object.values(ERROR_CATEGORIES),
      default: ERROR_CATEGORIES.API,
      index: true,
    },

    /** Application error code, when the failure was a deliberate AppError. */
    code: { type: String, maxlength: 60, index: true },

    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    userName: { type: String, maxlength: 160 },
    role: { type: String, maxlength: 40 },

    schoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null, index: true },
    schoolName: { type: String, maxlength: 160 },

    method: { type: String, maxlength: 10 },
    endpoint: { type: String, maxlength: 300, index: true },
    /** The matched route pattern, e.g. '/api/v1/buses/:busId' — groups alike errors. */
    routePattern: { type: String, maxlength: 300 },
    statusCode: { type: Number, index: true },

    message: { type: String, maxlength: 2000 },
    /** Operator-only. Never serialised to a client response. */
    stack: { type: String, maxlength: 20000 },
    /** The underlying error when one was wrapped, e.g. a driver-level failure. */
    causeMessage: { type: String, maxlength: 2000 },

    module: { type: String, maxlength: 80 },
    controller: { type: String, maxlength: 80 },
    service: { type: String, maxlength: 80 },

    /** All redacted. See utils/redact.js for what that guarantees. */
    safeParams: { type: Schema.Types.Mixed, default: undefined },
    safeQuery: { type: Schema.Types.Mixed, default: undefined },
    safeBody: { type: Schema.Types.Mixed, default: undefined },

    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 400 },
    referrer: { type: String, maxlength: 500 },

    durationMs: { type: Number },

    /** Set when an operator has triaged it. */
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolutionNote: { type: String, maxlength: 2000 },

    occurredAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: false, collection: 'errorLogs' },
);

errorLogSchema.index({ occurredAt: -1 });
errorLogSchema.index({ severity: 1, occurredAt: -1 });
errorLogSchema.index({ schoolId: 1, occurredAt: -1 });
errorLogSchema.index({ endpoint: 1, statusCode: 1, occurredAt: -1 });
errorLogSchema.index({ resolvedAt: 1, severity: 1 });

export const ErrorLog = mongoose.model('ErrorLog', errorLogSchema);
export default ErrorLog;
