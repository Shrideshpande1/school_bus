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
import {
  TRIP_TYPE,
  TRIP_STATUS,
  CHECKLIST_ITEMS,
  CREW_MODE,
  canTransition,
  isTripActive,
} from '../constants/domain.js';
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

    /**
     * How this run was crewed, frozen at creation from `Bus.crewMode`.
     *
     * Frozen for the same reason `busCapacity` is, and for one more: this field
     * decides whether the driver was allowed to touch the manifest. An
     * attendance event is permanent and has to stay explicable years later, so
     * the authority behind it cannot be a live field on the vehicle that
     * somebody may flip next term. Who was permitted to mark a child aboard on
     * the 4th of February is answered by the trip, not by the bus as it stands
     * today.
     */
    crewMode: {
      type: String,
      enum: Object.values(CREW_MODE),
      default: CREW_MODE.DRIVER_AND_CARETAKER,
    },

    tripType: { type: String, enum: Object.values(TRIP_TYPE), required: true, index: true },

    /** Calendar day at UTC midnight, so a day's trips group regardless of timezone. */
    serviceDate: { type: Date, required: true, index: true },

    /**
     * What this bus could seat on the day it ran, frozen at creation.
     *
     * `Bus.capacity` is a live field that an administrator edits — a vehicle is
     * refitted, a row of seats comes out, somebody corrects a typo. Measuring a
     * trip from last March against the number sitting on the bus today means a
     * single edit restates every utilisation figure the school has ever seen,
     * silently and retrospectively. The same reason the crew are recorded here
     * rather than read from the bus: this is history, and history does not get
     * to change when a form is saved.
     *
     * Null on every trip created before this existed. There is no migration
     * that could invent the number — the old value is genuinely unknown — so
     * readers count those trips as *unmeasured* and say so, rather than
     * quietly substituting today's capacity and producing a figure that looks
     * like a measurement.
     */
    busCapacity: { type: Number, default: null, min: 0 },

    /**
     * When this trip was *supposed* to leave, frozen at creation.
     *
     * Derived from the route's `morningStartTime`/`afternoonStartTime` in the
     * school's timezone. Frozen for the capacity reason above: a timetable is
     * edited when the timetable changes, and a route moved from 07:30 to 07:15
     * must not turn a year of punctual mornings into a year of fifteen-minute
     * delays.
     *
     * Null when the route carries no planned time for this trip type, which is
     * a legitimate state — a school can run buses without publishing a
     * timetable. `delayMinutes` is then null too, because there is nothing to
     * be late against.
     */
    scheduledDepartureAt: { type: Date, default: null },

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

    /**
     * Minutes late against the route's scheduled departure, written once when
     * the trip starts.
     *
     * **Departure, not arrival.** Arrival delay would be the more interesting
     * number and this product cannot honestly produce it: `RouteStop` carries a
     * planned time, but a trip records only `lastStopArrivedAt` — the most
     * recent arrival, overwritten at every stop — so there is no per-stop
     * actual to compare a per-stop plan against. Reporting a delay computed
     * from the one timestamp that survives would be a guess wearing a unit.
     * When stop arrivals are recorded individually, an arrival figure belongs
     * beside this one rather than replacing it.
     *
     * **Signed.** Negative means the bus left *early*, which is not a smaller
     * version of being on time: a child who reaches their stop at the printed
     * time and finds the bus already gone is a worse outcome than one who
     * waits. Clamping at zero would hide the failure that matters more, so the
     * sign is kept and the reports count early departures separately.
     *
     * Null until the trip starts, and null forever on a trip whose route had
     * no timetable or that predates `scheduledDepartureAt`. Null is not zero:
     * zero is "left on the minute", and defaulting unstarted trips to it would
     * make every scheduled trip count as a punctual one.
     */
    delayMinutes: { type: Number, default: null },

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
