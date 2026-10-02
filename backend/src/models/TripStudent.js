/**
 * TripStudent — one child's place on one trip's manifest.
 *
 * Built from the transport assignments in force on the service date, then
 * frozen. Freezing matters: if a child is reassigned at lunchtime, this
 * morning's manifest must still say who was actually expected this morning.
 * Reading it live from assignments would quietly rewrite the past.
 *
 * `status` here is *derived* state for fast reads. The boarding and offboarding
 * events are the source of truth (ADR-007) — this row is a projection of them,
 * updated in the same transaction. If the two ever disagree, the events win.
 */
import mongoose from 'mongoose';
import { MANIFEST_STATUS } from '../constants/domain.js';
import { optionalPoint } from './shared/pointSchema.js';

const { Schema } = mongoose;

const tripStudentSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true, index: true },

    /** The assignment this manifest row came from, for tracing it back. */
    assignmentId: { type: Schema.Types.ObjectId, ref: 'TransportAssignment', required: true },

    /** Copied at build time so the manifest survives a later route change. */
    pickupStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', required: true },
    dropStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', required: true },

    /**
     * Denormalised for the crew app. A caretaker on a moving bus needs the
     * manifest to render instantly and to keep working offline, and these
     * fields do not change mid-trip.
     */
    studentName: { type: String, required: true, maxlength: 160 },
    admissionNumber: { type: String, maxlength: 40 },
    className: { type: String, maxlength: 60 },
    /** e.g. "Must be handed to an adult". Shown on the manifest row. */
    transportInstructions: { type: String, maxlength: 500 },

    status: {
      type: String,
      enum: Object.values(MANIFEST_STATUS),
      default: MANIFEST_STATUS.EXPECTED,
      index: true,
    },

    boardedAt: Date,
    boardedStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', default: null },
    boardedLocation: optionalPoint(),

    offboardedAt: Date,
    offboardedStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', default: null },
    offboardedLocation: optionalPoint(),

    markedAbsentAt: Date,
    absenceReason: { type: String, maxlength: 300 },

    /** Who recorded the most recent change. */
    lastUpdatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'tripStudents' },
);

/** A student appears once per trip. */
tripStudentSchema.index({ tripId: 1, studentId: 1 }, { unique: true });
tripStudentSchema.index({ schoolId: 1, tripId: 1, status: 1 });
tripStudentSchema.index({ schoolId: 1, studentId: 1, createdAt: -1 });

/** Still aboard. The reconciliation check that blocks trip completion. */
tripStudentSchema.statics.countOnboard = function countOnboard(tripId, session) {
  return this.countDocuments({ tripId, status: MANIFEST_STATUS.ONBOARD }).session(session ?? null);
};

export const TripStudent = mongoose.model('TripStudent', tripStudentSchema);
export default TripStudent;
