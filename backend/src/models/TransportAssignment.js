/**
 * TransportAssignment — which bus a child travels on, and when (ADR-005).
 *
 * This exists instead of `student.busId`. Children change buses: a family moves
 * in October, a route is split in January, a bus breaks down on a Tuesday.
 * Overwriting a field would answer "which bus does this child use" while
 * destroying "which bus was this child on last Tuesday" — and the second
 * question is the one asked when something has gone wrong.
 *
 * So assignments are effective-dated. Changing a bus closes the old record with
 * an `effectiveTo` and opens a new one. Nothing is ever edited in place.
 *
 * PERMANENT vs TEMPORARY
 * ----------------------
 * A breakdown creates a TEMPORARY assignment onto the replacement bus
 * (docs/WORKFLOWS.md §3). It does not touch the PERMANENT one, so when the
 * temporary record lapses the child's normal arrangement is simply there again,
 * with no restore step that someone could forget.
 */
import mongoose from 'mongoose';
import { ASSIGNMENT_STATUS, ASSIGNMENT_KIND } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const transportAssignmentSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.ASSIGNMENT),
    },

    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true, index: true },

    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', required: true, index: true },

    /**
     * Usually the same stop twice, but not always: a child may be collected
     * from home and dropped at a grandparent's.
     */
    pickupStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', required: true },
    dropStopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', required: true },

    kind: {
      type: String,
      enum: Object.values(ASSIGNMENT_KIND),
      default: ASSIGNMENT_KIND.PERMANENT,
      index: true,
    },

    /** Set on a TEMPORARY assignment: the permanent record it stands in for. */
    replacesAssignmentId: { type: Schema.Types.ObjectId, ref: 'TransportAssignment', default: null },
    /** The incident that caused a temporary reassignment. */
    incidentId: { type: Schema.Types.ObjectId, ref: 'VehicleIncident', default: null },

    effectiveFrom: { type: Date, required: true, default: () => new Date(), index: true },
    /** Null while current. Set, never deleted, when the assignment ends. */
    effectiveTo: { type: Date, default: null, index: true },

    status: {
      type: String,
      enum: Object.values(ASSIGNMENT_STATUS),
      default: ASSIGNMENT_STATUS.ACTIVE,
      index: true,
    },

    /**
     * Which legs the child travels. A child collected by a parent in the
     * afternoon rides in the morning only, and must not appear on the afternoon
     * manifest — an unexpected name there is exactly what reconciliation flags.
     */
    morningTrip: { type: Boolean, default: true },
    afternoonTrip: { type: Boolean, default: true },

    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    endedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    endedReason: { type: String, maxlength: 500 },
    notes: { type: String, maxlength: 1000 },
  },
  { timestamps: true, collection: 'transportAssignments' },
);

/* Indexes ------------------------------------------------------------------ */

/** The manifest query: who is on this bus, on this route, right now. */
transportAssignmentSchema.index({ schoolId: 1, busId: 1, status: 1, effectiveTo: 1 });
transportAssignmentSchema.index({ schoolId: 1, routeId: 1, status: 1, effectiveTo: 1 });
transportAssignmentSchema.index({ schoolId: 1, studentId: 1, effectiveFrom: -1 });
transportAssignmentSchema.index({ schoolId: 1, status: 1, kind: 1 });

/**
 * A student may hold at most one *active permanent* assignment at a time.
 *
 * The partial filter is what makes this correct: historical records all have an
 * `effectiveTo`, and a temporary assignment is allowed to coexist with the
 * permanent one it temporarily supersedes. A plain unique index would reject
 * both of those legitimate cases.
 */
transportAssignmentSchema.index(
  { studentId: 1, kind: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: ASSIGNMENT_STATUS.ACTIVE,
      effectiveTo: null,
      kind: ASSIGNMENT_KIND.PERMANENT,
    },
  },
);

/* Invariants --------------------------------------------------------------- */

transportAssignmentSchema.pre('validate', function enforceDates(next) {
  if (this.effectiveTo && this.effectiveFrom && this.effectiveTo < this.effectiveFrom) {
    return next(new Error('An assignment cannot end before it begins.'));
  }
  if (!this.morningTrip && !this.afternoonTrip) {
    return next(new Error('An assignment must cover at least one of the morning or afternoon trip.'));
  }
  return next();
});

/** Currently in force, as of `at`. */
transportAssignmentSchema.methods.isCurrent = function isCurrent(at = new Date()) {
  return (
    this.status === ASSIGNMENT_STATUS.ACTIVE &&
    this.effectiveFrom <= at &&
    (this.effectiveTo === null || this.effectiveTo > at)
  );
};

/**
 * Query fragment for assignments in force at a moment in time.
 *
 * Deliberately filters on dates rather than on `status === ACTIVE`. The two are
 * different questions: an assignment that ended in October still *was* in force
 * in September, and "which bus was this child on last Tuesday" has to be
 * answerable — that is the whole reason assignments are effective-dated
 * (ADR-005). Requiring ACTIVE would make every past date return nothing.
 *
 * For `at = now` the date range already excludes ended assignments, because
 * ending one sets `effectiveTo`.
 *
 * SUSPENDED is excluded at any date: it means "not in force", not "ended".
 */
export const assignmentInForceAt = (at = new Date()) => ({
  status: { $ne: ASSIGNMENT_STATUS.SUSPENDED },
  effectiveFrom: { $lte: at },
  $or: [{ effectiveTo: null }, { effectiveTo: { $gt: at } }],
});

/**
 * Assignments in force at any point during a calendar day.
 *
 * This is what a trip manifest needs, and it is not the same question as
 * `assignmentInForceAt`. A service date is stored at UTC midnight, so asking
 * "in force at that instant" excludes any assignment created later the same
 * morning — the child would be enrolled for transport and missing from the
 * manifest, which is precisely the error that leaves someone at a stop.
 *
 * Overlap semantics instead: the assignment began before the day ended, and had
 * not ended before the day began.
 */
export const assignmentInForceOnDay = (serviceDate = new Date()) => {
  const dayStart = new Date(serviceDate);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  return {
    status: { $ne: ASSIGNMENT_STATUS.SUSPENDED },
    effectiveFrom: { $lt: dayEnd },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gt: dayStart } }],
  };
};

export const TransportAssignment = mongoose.model('TransportAssignment', transportAssignmentSchema);
export default TransportAssignment;
