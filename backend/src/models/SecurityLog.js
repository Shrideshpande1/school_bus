/**
 * Security log — someone attempted something.
 *
 * Failed logins, refresh-token replay, cross-tenant probes, denied permissions,
 * unauthorized socket room joins. A single entry is usually noise; the value is
 * in the pattern, so these are indexed for counting by actor, by IP and by
 * school over a time window.
 *
 * A cross-tenant attempt in particular is the signal that matters most in a
 * multi-tenant product handling children's data, and it is recorded whether the
 * attempt was malicious or a frontend bug.
 */
import mongoose from 'mongoose';
import { SECURITY_EVENT } from '../constants/domain.js';
import { ERROR_SEVERITY } from '../constants/errorCodes.js';

const { Schema } = mongoose;

const securityLogSchema = new Schema(
  {
    event: { type: String, enum: Object.values(SECURITY_EVENT), required: true, index: true },

    severity: {
      type: String,
      enum: Object.values(ERROR_SEVERITY),
      default: ERROR_SEVERITY.MEDIUM,
      index: true,
    },

    /** The school the actor belongs to — not necessarily the one they reached for. */
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null, index: true },
    /** On a cross-tenant attempt, the school whose data was requested. */
    targetSchoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null },

    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    /**
     * The identifier supplied at the attempt. For a failed login this is the
     * email typed in, which may belong to no account at all — that is precisely
     * what makes it worth keeping.
     */
    identifier: { type: String, maxlength: 254 },
    role: { type: String, maxlength: 40 },

    method: { type: String, maxlength: 10 },
    endpoint: { type: String, maxlength: 300 },

    ip: { type: String, maxlength: 64, index: true },
    userAgent: { type: String, maxlength: 400 },

    /** Redacted before it gets here. Never raw credentials. */
    detail: { type: Schema.Types.Mixed, default: undefined },

    correlationId: { type: String, maxlength: 64, index: true },

    occurredAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: false, collection: 'securityLogs' },
);

securityLogSchema.index({ occurredAt: -1 });
securityLogSchema.index({ event: 1, occurredAt: -1 });
securityLogSchema.index({ ip: 1, event: 1, occurredAt: -1 });
securityLogSchema.index({ schoolId: 1, occurredAt: -1 });
securityLogSchema.index({ identifier: 1, occurredAt: -1 });

export const SecurityLog = mongoose.model('SecurityLog', securityLogSchema);
export default SecurityLog;
