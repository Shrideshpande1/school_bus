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

    /**
     * The calendar day this row belongs to, copied from the trip at build time.
     *
     * Denormalised on purpose, and not for the usual reason. "How many children
     * travelled each day last month" is the one question every attendance
     * report asks, and without this field the only way to answer it is to pull
     * a month of trips, collect their ids, and match on `tripId: { $in: … }` —
     * a two-stage query whose first stage grows with the fleet and whose second
     * carries a filter the size of the window. With the day on the row it is
     * one indexed aggregation that never touches `trips` at all.
     *
     * It cannot drift from `Trip.serviceDate`, because a trip's service date is
     * immutable in practice: it is half of the unique key that stops a bus
     * running two morning trips on one day, so moving it would mean deleting
     * the trip and building a new manifest anyway.
     *
     * Not `required`: rows written before this existed have no value, and a
     * required field would make every one of them fail validation the next
     * time a caretaker marked a child aboard. Readers filter on a date range,
     * which excludes a null row rather than mis-counting it.
     */
    serviceDate: { type: Date, default: null },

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

/**
 * The per-day attendance aggregate, in one index.
 *
 * Tenant first because every read is tenant-scoped and nothing may ever scan
 * across schools; then the day, which is the range the report asks for; then
 * the status it groups by, so the group is served from the index rather than
 * from the documents. `{schoolId, studentId, createdAt}` above cannot do this
 * job — it is ordered by child, and the report is ordered by day.
 */
tripStudentSchema.index({ schoolId: 1, serviceDate: 1, status: 1 });

/** Still aboard. The reconciliation check that blocks trip completion. */
tripStudentSchema.statics.countOnboard = function countOnboard(tripId, session) {
  return this.countDocuments({ tripId, status: MANIFEST_STATUS.ONBOARD }).session(session ?? null);
};

export const TripStudent = mongoose.model('TripStudent', tripStudentSchema);
export default TripStudent;
