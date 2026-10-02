/**
 * Trip — one run of one bus on one day (ADR-004).
 *
 * Operational history belongs here, not on the Bus. A bus is a vehicle that
 * exists for years; a trip is a bounded event with a crew, a manifest, a
 * timeline and an outcome. Attaching "when did it leave" to the bus would mean
 * a fleet of eight buses could answer only eight questions.
 *
 * The timeline is embedded rather than a separate collection: it is only ever
 * read with its trip, it is append-only, and a morning run produces perhaps
 * forty entries. A join would buy nothing.
 */
import mongoose from 'mongoose';
import { TRIP_TYPE, TRIP_STATUS, CHECKLIST_ITEMS, canTransition, isTripActive } from '../constants/domain.js';
import { optionalPoint } from './shared/pointSchema.js';
import { tripPublicId } from '../utils/publicId.js';
import { Counter } from './Counter.js';

const { Schema } = mongoose;

/**
 * Pre-trip vehicle inspection.
 *
 * Every item must be answered before a trip can start, and a failed item
 * requires a note. A checklist that can be submitted blank is a checklist
 * nobody reads.
 */
const checklistItemSchema = new Schema(
  {
    item: { type: String, enum: CHECKLIST_ITEMS, required: true },
    ok: { type: Boolean, required: true },
    note: { type: String, maxlength: 300 },
  },
  { _id: false },
);

/**
 * One entry in the trip timeline.
 *
 * This is the audit trail an operations team reads after an incident:
 * "07:01 trip started, 07:10 arrived at Latur Market, 07:11 Aarav boarded".
 */
const timelineEntrySchema = new Schema(
  {
    at: { type: Date, required: true, default: () => new Date() },
    type: { type: String, required: true, maxlength: 60 },
    message: { type: String, maxlength: 300 },
    /** Who or what caused it — a crew member, or the geofence watcher. */
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, maxlength: 160 },
    stopId: { type: Schema.Types.ObjectId, ref: 'RouteStop', default: null },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', default: null },
    location: optionalPoint(),
    detail: { type: Schema.Types.Mixed, default: undefined },
  },
  { _id: true },
);

const tripSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    /**
     * Date plus a daily sequence: TRIP-20261002-0007. How operations refer to it.
     *
     * The sequence restarts per school per day, so a school's first trip of the
     * morning is always 0001 — numbering that interleaved across tenants would
     * be meaningless to the people reading it. That makes the id unique within
     * a school rather than globally; see the compound index below.
     */
    publicId: { type: String, required: true, immutable: true },

    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', required: true, index: true },

    /**
     * The crew who actually ran it, recorded on the trip rather than read from
     * the bus — a substitute driver on one morning must not rewrite history for
     * every other trip that bus ever made.
     */
    driverId: { type: Schema.Types.ObjectId, ref: 'Driver', default: null },
    caretakerId: { type: Schema.Types.ObjectId, ref: 'Caretaker', default: null },

    tripType: { type: String, enum: Object.values(TRIP_TYPE), required: true, index: true },

    /** Calendar day at UTC midnight, so a day's trips group regardless of timezone. */
    serviceDate: { type: Date, required: true, index: true },

    status: {
      type: String,
      enum: Object.values(TRIP_STATUS),
      default: TRIP_STATUS.SCHEDULED,
      index: true,
    },

    checklist: { type: [checklistItemSchema], default: [] },
    checklistCompletedAt: Date,
    checklistCompletedBy: { type: Schema.Types.ObjectId, ref: 'User' },

    startedAt: Date,
    startedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    startLocation: optionalPoint(),

    endedAt: Date,
    endedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    endLocation: optionalPoint(),

    /** Stops already visited, so "next stop" survives a crew app restart. */
    currentStopIndex: { type: Number, default: 0, min: 0 },
    lastStopArrivedAt: Date,

    /**
     * End-of-trip reconciliation (docs/WORKFLOWS.md §6).
     *
     * A trip cannot complete while a student is still ONBOARD. When an
     * authorized user overrides that, the override is recorded here —
     * permanently, and with a reason.
     */
    reconciliation: {
      expected: { type: Number, default: 0 },
      boarded: { type: Number, default: 0 },
      offboarded: { type: Number, default: 0 },
      absent: { type: Number, default: 0 },
      /** Students still marked ONBOARD when the trip ended. Must normally be empty. */
      unaccountedStudentIds: {
        type: [{ type: Schema.Types.ObjectId, ref: 'Student' }],
        default: [],
      },
      completedCleanly: { type: Boolean, default: null },
      overriddenBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      overriddenAt: Date,
      overrideReason: { type: String, maxlength: 1000 },
    },

    timeline: { type: [timelineEntrySchema], default: [] },

    /** Minutes late against the route's scheduled departure. */
    delayMinutes: { type: Number, default: 0 },

    cancelledReason: { type: String, maxlength: 500 },
    notes: { type: String, maxlength: 2000 },
  },
  { timestamps: true, collection: 'trips' },
);

/* Indexes ------------------------------------------------------------------ */

/** One trip per bus per type per day — a bus cannot run two morning runs. */
tripSchema.index({ schoolId: 1, busId: 1, serviceDate: 1, tripType: 1 }, { unique: true });

/**
 * Public ids are unique within a school, not globally, because the daily
 * sequence restarts per school. Every lookup is tenant-scoped already, so this
 * is the correct constraint — a global unique index would make the second
 * school's first trip of the day collide with the first school's.
 */
tripSchema.index({ schoolId: 1, publicId: 1 }, { unique: true });
tripSchema.index({ schoolId: 1, serviceDate: -1, status: 1 });
tripSchema.index({ schoolId: 1, status: 1 });
tripSchema.index({ schoolId: 1, driverId: 1, serviceDate: -1 });
tripSchema.index({ schoolId: 1, caretakerId: 1, serviceDate: -1 });

/* Behaviour ---------------------------------------------------------------- */

tripSchema.virtual('isActive').get(function active() {
  return isTripActive(this.status);
});

tripSchema.virtual('checklistPassed').get(function passed() {
  return (
    this.checklist.length === CHECKLIST_ITEMS.length && this.checklist.every((entry) => entry.ok)
  );
});

/** Whether this trip may move to `next`. The guard lives in constants/domain.js. */
tripSchema.methods.canMoveTo = function canMoveTo(next) {
  return canTransition(this.status, next);
};

/**
 * Append a timeline entry.
 *
 * Does not save: callers add several entries inside one transaction and persist
 * once, so a boarding event and its timeline line either both land or neither does.
 */
tripSchema.methods.addTimeline = function addTimeline(entry) {
  this.timeline.push({ at: new Date(), ...entry });
  return this;
};

/**
 * Build the date-plus-sequence public id.
 *
 * The sequence comes from an atomic counter rather than from counting trips,
 * because counting is a read-modify-write that two concurrent creates both win.
 * Call this *before* opening a transaction: a duplicate key would abort the
 * transaction and poison its session. See `models/Counter.js`.
 */
tripSchema.statics.nextPublicId = async function nextPublicId(schoolId, serviceDate) {
  const dayStart = new Date(serviceDate);
  dayStart.setUTCHours(0, 0, 0, 0);

  const ymd = dayStart.toISOString().slice(0, 10).replace(/-/g, '');
  // Scoped per school per day: a school's first trip is always 0001.
  const sequence = await Counter.next(`trip:${schoolId}:${ymd}`);

  return tripPublicId(dayStart, sequence);
};

export const Trip = mongoose.model('Trip', tripSchema);
export default Trip;
