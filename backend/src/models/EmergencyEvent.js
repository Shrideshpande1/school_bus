/**
 * EmergencyEvent — somebody on a bus pressed the button.
 *
 * The most consequential record in the system, and the one with the fewest
 * obstacles in front of creating it. A caretaker raising an emergency is in a
 * situation where the software's job is to get out of the way: no confirmation
 * dialog, no required description, no validation that can refuse. Type and
 * location, and the school knows.
 *
 * Correspondingly, these are **never deleted**. docs/SECURITY.md and the brief
 * both say so, and the schema enforces it rather than trusting the service
 * layer — an emergency that can be removed is an emergency that can be removed
 * by whoever caused it.
 */
import mongoose from 'mongoose';
import { EMERGENCY_TYPE, INCIDENT_STATUS } from '../constants/domain.js';
import { requiredPoint } from './shared/pointSchema.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/** An append-only note on a live emergency, so the response is traceable. */
const updateSchema = new Schema(
  {
    at: { type: Date, required: true, default: () => new Date() },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, maxlength: 160 },
    note: { type: String, required: true, maxlength: 1000 },
  },
  { _id: true },
);

const emergencyEventSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.EMERGENCY),
    },

    type: { type: String, enum: Object.values(EMERGENCY_TYPE), required: true, index: true },

    /**
     * Optional. A crew member pressing the button under pressure should not be
     * made to type, and a blank description with an accurate type and location
     * is worth far more than a delayed one.
     */
    description: { type: String, maxlength: 2000 },

    busId: { type: Schema.Types.ObjectId, ref: 'Bus', default: null, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', default: null },

    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    triggeredByName: { type: String, maxlength: 160 },
    triggeredByRole: { type: String, maxlength: 40 },

    /** Captured automatically. Where the bus was when the button was pressed. */
    location: requiredPoint(),
    locationAccuracy: { type: Number },

    /**
     * How many children were aboard at that moment, frozen here.
     *
     * The manifest keeps changing; this does not. "Thirty-one children were on
     * that bus" is the first question anyone asks, and reconstructing it later
     * from events is both slow and arguable.
     */
    studentsOnboard: { type: Number, default: 0 },
    studentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Student' }], default: [] },

    status: {
      type: String,
      enum: Object.values(INCIDENT_STATUS),
      default: INCIDENT_STATUS.OPEN,
      index: true,
    },

    acknowledgedAt: Date,
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    resolvedAt: Date,
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolutionNote: { type: String, maxlength: 2000 },

    updates: { type: [updateSchema], default: [] },

    /** Who was alerted, for answering "was anyone told" afterwards. */
    notifiedUserIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },

    raisedAt: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { timestamps: true, collection: 'emergencyEvents' },
);

/* Indexes ------------------------------------------------------------------ */

/** The safety dashboard: open emergencies first, newest first. */
emergencyEventSchema.index({ schoolId: 1, status: 1, raisedAt: -1 });
emergencyEventSchema.index({ schoolId: 1, raisedAt: -1 });
emergencyEventSchema.index({ tripId: 1 });
emergencyEventSchema.index({ location: '2dsphere' });

/* Retention ---------------------------------------------------------------- */

/**
 * Refuse deletion at the schema level.
 *
 * The service layer never deletes one, but a future caller might, and the whole
 * value of this collection rests on the records surviving. Blocking it here
 * means a mistake fails loudly rather than quietly destroying the only account
 * of what happened.
 */
const refuseDeletion = function refuse(next) {
  next(new Error('Emergency events are retained permanently and cannot be deleted.'));
};

emergencyEventSchema.pre('deleteOne', refuseDeletion);
emergencyEventSchema.pre('deleteMany', refuseDeletion);
emergencyEventSchema.pre('findOneAndDelete', refuseDeletion);

emergencyEventSchema.virtual('isOpen').get(function isOpen() {
  return this.status !== INCIDENT_STATUS.RESOLVED && this.status !== INCIDENT_STATUS.CLOSED;
});

export const EmergencyEvent = mongoose.model('EmergencyEvent', emergencyEventSchema);
export default EmergencyEvent;
