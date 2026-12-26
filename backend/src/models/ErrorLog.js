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
 *
 * **A row is a group, not an occurrence** (`SA-07`). It used to be one document
 * per throw, which meant a single bad deploy wrote the same stack ten thousand
 * times and buried every other problem under it — the operator's screen showed
 * one fault repeated to the bottom of the page. Occurrences sharing a
 * `fingerprint` now collapse onto one document that carries `count`,
 * `firstSeenAt` and `lastSeenAt` plus the most recent sample. "Started at 07:42,
 * 9,311 times, still happening" is the sentence an operator needs, and it is
 * one row.
 *
 * Grouping is deliberately scoped to the *unresolved* document: resolving one
 * takes it out of the upsert key, so the next occurrence opens a fresh group.
 * A regression after a fix is a new thing to look at, not a counter ticking up
 * on something somebody has already signed off.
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

    /**
     * What makes two occurrences the same problem: code, route pattern and a
     * message with its identifiers normalised out. Never the correlation ID —
     * that is unique per request, and fingerprinting on it would recreate
     * exactly the one-row-per-occurrence behaviour this field exists to end.
     *
     * Absent on documents written before `SA-07`. The uniqueness index below is
     * restricted to documents that have one, so the old rows keep working and
     * no migration is needed to deploy this.
     */
    fingerprint: { type: String, maxlength: 64, index: true },

    /** Occurrences folded into this group, including the first. */
    count: { type: Number, default: 1, min: 1 },
    firstSeenAt: { type: Date },
    lastSeenAt: { type: Date },

    /**
     * Ties the *most recent* occurrence to the request and to every log line it
     * produced. A group holds one sample, not all of them: a thousand stack
     * traces of the same fault answer no question the newest one does not, and
     * storing them is how a log collection becomes the largest thing in the
     * database.
     */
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

    /**
     * React's component stack, present only on a browser crash. It is the half
     * of a frontend report that a minified JavaScript stack cannot give you —
     * which component threw, rather than which bundle chunk.
     */
    componentStack: { type: String, maxlength: 4000 },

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

    /**
     * The most recent occurrence, kept in step with `lastSeenAt`.
     *
     * The two say the same thing and both are here on purpose: every existing
     * index, the default sort and the `sinceHours` window all read
     * `occurredAt`, and a grouped row sorted by when it *first* appeared would
     * leave a fault that started last week and is still firing at the bottom of
     * the operator's screen. `firstSeenAt` holds the other end.
     */
    occurredAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: false, collection: 'errorLogs' },
);

errorLogSchema.index({ occurredAt: -1 });
errorLogSchema.index({ severity: 1, occurredAt: -1 });
errorLogSchema.index({ schoolId: 1, occurredAt: -1 });
errorLogSchema.index({ endpoint: 1, statusCode: 1, occurredAt: -1 });
errorLogSchema.index({ resolvedAt: 1, severity: 1 });

/**
 * One open group per fingerprint, enforced by the database rather than by the
 * service that writes it.
 *
 * `errorLogService` upserts on `{ fingerprint, resolvedAt: null }`, and two
 * requests failing in the same millisecond would otherwise both miss and both
 * insert — the grouping would then hold everywhere except under the load that
 * makes grouping matter. With this index the loser gets a duplicate-key error
 * and retries into the winner's document.
 *
 * Partial on two counts: rows written before `SA-07` have no fingerprint and
 * must stay valid, and a resolved group has to be allowed to sit alongside the
 * fresh one that a later occurrence opens.
 */
errorLogSchema.index(
  { fingerprint: 1 },
  {
    unique: true,
    partialFilterExpression: { fingerprint: { $type: 'string' }, resolvedAt: null },
    name: 'open_group_fingerprint',
  },
);

export const ErrorLog = mongoose.model('ErrorLog', errorLogSchema);
export default ErrorLog;
