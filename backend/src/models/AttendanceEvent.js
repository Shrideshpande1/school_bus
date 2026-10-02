/**
 * AttendanceEvent — a child boarded, left, or did not travel (ADR-007).
 *
 * One collection for boarding, offboarding and absence rather than three. They
 * share every field, they are always read together to reconstruct a trip, and
 * "what happened to this child today" should be one query, not a union of three.
 *
 * These records are immutable and are never deleted. A boarding event is the
 * school's evidence that a named adult saw a named child get on a named bus at
 * a recorded time and place. Editing one after the fact would destroy exactly
 * the property that makes it worth keeping — so there is no update path
 * anywhere in the codebase, and a correction is a new event, not an edit.
 *
 * Idempotency
 * -----------
 * The crew app works offline and retries. A caretaker on a bumping bus taps
 * ONBOARD three times. Both produce duplicate submissions, and a duplicate
 * boarding event would corrupt reconciliation — the count would say four
 * children aboard when three are.
 *
 * So every submission carries a `clientEventId` generated on the device, and a
 * unique index makes the second write fail rather than succeed quietly. The
 * service treats that failure as success and returns the original event, which
 * is what idempotent means: the same request twice has the same effect as once.
 */
import mongoose from 'mongoose';
import { ATTENDANCE_EVENT } from '../constants/domain.js';
import { optionalPoint } from './shared/pointSchema.js';

const { Schema } = mongoose;

const attendanceEventSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },

    eventType: { type: String, enum: Object.values(ATTENDANCE_EVENT), required: true, index: true },

    /** Where it was meant to happen. Null for an absence. */
    stopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', default: null },

    /**
     * Two timestamps, deliberately.
     *
     * `occurredAt` is when the device says it happened — which for an offline
     * event may be an hour before it was submitted. `recordedAt` is when the
     * server received it. docs/REALTIME.md: do not trust client timestamps
     * blindly. Keeping both means an implausible device clock is visible rather
     * than silently believed.
     */
    occurredAt: { type: Date, required: true, index: true },
    recordedAt: { type: Date, required: true, default: () => new Date() },

    /** Where the bus was. Required for boarding and offboarding. */
    location: optionalPoint(),
    /** GPS accuracy in metres at the moment of capture, when the device reported it. */
    locationAccuracy: { type: Number },

    /** The person who recorded it — normally the caretaker. */
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recordedByName: { type: String, maxlength: 160 },
    deviceId: { type: String, maxlength: 128 },

    /** Device-generated idempotency key. See the note above. */
    clientEventId: { type: String, required: true, maxlength: 64 },

    /** True when it arrived through the offline sync endpoint rather than live. */
    syncedOffline: { type: Boolean, default: false },

    reason: { type: String, maxlength: 300 },
    notes: { type: String, maxlength: 500 },
  },
  {
    // `recordedAt` is the meaningful creation time; createdAt would duplicate it.
    timestamps: false,
    collection: 'attendanceEvents',
  },
);

/* Indexes ------------------------------------------------------------------ */

/**
 * The idempotency guarantee.
 *
 * Scoped to the school rather than global: two schools' devices could in
 * principle generate the same id, and one school's retry must never collide
 * with another's event.
 */
attendanceEventSchema.index({ schoolId: 1, clientEventId: 1 }, { unique: true });

/** Rebuilding a trip's attendance, in order. */
attendanceEventSchema.index({ tripId: 1, occurredAt: 1 });
attendanceEventSchema.index({ schoolId: 1, studentId: 1, occurredAt: -1 });
attendanceEventSchema.index({ schoolId: 1, busId: 1, occurredAt: -1 });
attendanceEventSchema.index({ schoolId: 1, eventType: 1, occurredAt: -1 });

/* Immutability -------------------------------------------------------------- */

/**
 * Refuse any update at the schema level.
 *
 * The service layer never calls these, but a future caller might, and the whole
 * value of this collection rests on the records not changing. Blocking it here
 * means a mistake fails loudly instead of silently rewriting evidence.
 */
const refuseMutation = function refuse(next) {
  next(new Error('Attendance events are immutable. Record a correcting event instead.'));
};

attendanceEventSchema.pre('updateOne', refuseMutation);
attendanceEventSchema.pre('updateMany', refuseMutation);
attendanceEventSchema.pre('findOneAndUpdate', refuseMutation);
attendanceEventSchema.pre('deleteOne', refuseMutation);
attendanceEventSchema.pre('deleteMany', refuseMutation);

/**
 * Boarding and offboarding must say where they happened; an absence need not,
 * because nothing physically occurred at a place.
 */
attendanceEventSchema.pre('validate', function requireLocation(next) {
  const needsLocation =
    this.eventType === ATTENDANCE_EVENT.ONBOARD || this.eventType === ATTENDANCE_EVENT.OFFBOARD;

  if (needsLocation && !this.location?.coordinates) {
    return next(new Error(`A ${this.eventType} event must record where it happened.`));
  }
  return next();
});

export const AttendanceEvent = mongoose.model('AttendanceEvent', attendanceEventSchema);
export default AttendanceEvent;
