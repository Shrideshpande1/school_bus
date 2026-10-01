/**
 * Audit log — someone did something.
 *
 * Distinct from the error log (something went wrong) and the security log
 * (someone attempted something). This is the operational record: who assigned
 * which child to which bus, who marked a student aboard, who overrode a
 * reconciliation failure.
 *
 * Append-only from the application's point of view — there is no update or
 * delete path anywhere in the codebase, and per docs/SECURITY.md these records
 * are retained under policy rather than cleaned up casually.
 */
import mongoose from 'mongoose';
import { AUDIT_ACTION } from '../constants/domain.js';

const { Schema } = mongoose;

const auditLogSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null, index: true },

    action: { type: String, enum: Object.values(AUDIT_ACTION), required: true, index: true },

    /** Who acted. Denormalised so the record stays readable if the user is renamed. */
    actor: {
      userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      name: { type: String, maxlength: 160 },
      role: { type: String, maxlength: 40 },
      /** True when a SYSTEM_ADMIN acted inside a tenant. Always worth surfacing. */
      crossTenant: { type: Boolean, default: false },
    },

    /** What was acted upon. */
    target: {
      type: { type: String, maxlength: 40 }, // 'Bus', 'Student', 'Trip', ...
      id: { type: Schema.Types.ObjectId, default: null },
      publicId: { type: String, maxlength: 40 },
      label: { type: String, maxlength: 200 }, // human-readable, e.g. 'BUS-003'
    },

    /**
     * Field-level before/after for update actions, already redacted.
     * Shape: { field: { from, to } }
     */
    changes: { type: Schema.Types.Mixed, default: undefined },

    /** Operational context: which trip, which bus, which stop. */
    context: { type: Schema.Types.Mixed, default: undefined },

    correlationId: { type: String, maxlength: 64, index: true },
    ip: { type: String, maxlength: 64 },
    userAgent: { type: String, maxlength: 400 },

    occurredAt: { type: Date, default: () => new Date(), index: true },
  },
  {
    // `occurredAt` is the meaningful timestamp; createdAt would only duplicate it.
    timestamps: false,
    collection: 'auditLogs',
  },
);

auditLogSchema.index({ schoolId: 1, occurredAt: -1 });
auditLogSchema.index({ schoolId: 1, action: 1, occurredAt: -1 });
auditLogSchema.index({ 'actor.userId': 1, occurredAt: -1 });
auditLogSchema.index({ 'target.id': 1, occurredAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export default AuditLog;
