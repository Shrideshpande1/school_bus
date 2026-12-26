/**
 * Complaint — a parent raised something, and somebody has to answer it
 * (`WORKFLOWS.md §8`, `PA-09`, `SC-21`, `SC-30`, `TE-07`).
 *
 * One collection for queries and complaints. The office works them through
 * the same queue, and a parent does not reliably know which they are raising:
 * "the bus did not come this morning" is a question right up until it turns
 * out nobody had told them the route changed.
 *
 * **Addressed, not broadcast.** The parent names who it is for — the class
 * teacher, the office, the caretaker, the driver — because a parent who
 * watched the driver overtake on a blind bend is not raising it with the
 * class teacher. Routing decides who is *asked* to answer; the office sees
 * everything regardless, which is what makes the queue a queue.
 *
 * **The thread is append-only.** Each reply is a message, never an edit, so
 * "what did the school actually tell this parent" has one answer. The same
 * reasoning as `EmergencyEvent.updates` and for the same reason: a record of
 * a conversation that can be rewritten is not a record.
 *
 * **Safety ones are retained.** `CLAUDE.md` requires student-safety records to
 * survive and not be silently deleted, and `SC-30` says so again. Deletion is
 * refused at the schema level rather than merely avoided in the service,
 * because the service is not the only thing that can reach a collection.
 */
import mongoose from 'mongoose';
import {
  COMPLAINT_KIND,
  COMPLAINT_CATEGORY,
  COMPLAINT_RECIPIENT,
  INCIDENT_STATUS,
  isSafetyComplaint,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/**
 * One turn in the conversation.
 *
 * `isInternal` is a note the staff write to each other — "spoke to the driver,
 * he disputes it" — and the parent never sees it. Kept on the same thread
 * rather than in a second place, because a side-channel is how the account of
 * what happened ends up in two halves that disagree.
 */
const messageSchema = new Schema(
  {
    at: { type: Date, required: true, default: () => new Date() },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, maxlength: 160 },
    byRole: { type: String, maxlength: 40 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    isInternal: { type: Boolean, default: false },
  },
  { _id: true },
);

const complaintSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.COMPLAINT),
    },

    kind: {
      type: String,
      enum: Object.values(COMPLAINT_KIND),
      default: COMPLAINT_KIND.QUERY,
      required: true,
    },

    category: {
      type: String,
      enum: Object.values(COMPLAINT_CATEGORY),
      default: COMPLAINT_CATEGORY.OTHER,
      required: true,
      index: true,
    },

    subject: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },

    /* Who raised it ------------------------------------------------------- */

    raisedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    raisedByName: { type: String, maxlength: 160 },

    /** The child it concerns. Optional: not every query is about one child. */
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', default: null, index: true },

    /* Who it is addressed to ---------------------------------------------- */

    recipientType: {
      type: String,
      enum: Object.values(COMPLAINT_RECIPIENT),
      default: COMPLAINT_RECIPIENT.OFFICE,
      required: true,
      index: true,
    },

    /**
     * The staff member named, when one was.
     *
     * A `User` rather than a `Teacher`/`Driver`/`Caretaker` id, because what
     * the service needs to answer is "may this signed-in person see it", and
     * that question is about accounts. The staff record is reachable from the
     * user when a name is wanted.
     */
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    recipientName: { type: String, maxlength: 160 },

    /* The parent's evidence ------------------------------------------------ */

    /**
     * The notification that prompted it (`PA-09`).
     *
     * "It said he was dropped off at 15:42 and he was not there" is the
     * parent's case, and making them retype it loses the one piece of the
     * record that is not an account of memory.
     */
    notificationId: { type: Schema.Types.ObjectId, ref: 'Notification', default: null },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null, index: true },
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', default: null, index: true },

    /* Handling ------------------------------------------------------------- */

    status: {
      type: String,
      enum: Object.values(INCIDENT_STATUS),
      default: INCIDENT_STATUS.OPEN,
      required: true,
      index: true,
    },

    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    assignedToName: { type: String, maxlength: 160 },
    assignedAt: Date,

    messages: { type: [messageSchema], default: [] },

    /**
     * When an answer is due.
     *
     * Set on creation from the school's configured window, so the clock starts
     * when the parent pressed send rather than when somebody got round to
     * opening it. Stored rather than computed so that changing the school's
     * setting does not retrospectively make yesterday's queue look late.
     */
    dueAt: { type: Date, index: true },

    acknowledgedAt: Date,
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    resolvedAt: Date,
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** Required to resolve a safety one. Enforced in the service. */
    resolutionNote: { type: String, maxlength: 2000 },

    closedAt: Date,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    /**
     * Frozen at creation rather than derived from `category` on read.
     *
     * The category can be corrected by the office; whether this record is
     * subject to the retention rule should not quietly change when they do.
     */
    isSafety: { type: Boolean, default: false, index: true },

    raisedAt: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { timestamps: true, collection: 'complaints' },
);

/* Indexes ------------------------------------------------------------------ */

/** The office's queue: open first, oldest first — the one waiting longest. */
complaintSchema.index({ schoolId: 1, status: 1, raisedAt: 1 });
/** A teacher's own: what was addressed to me and is not finished. */
complaintSchema.index({ schoolId: 1, recipientUserId: 1, status: 1 });
/** A parent's own threads, newest first. */
complaintSchema.index({ schoolId: 1, raisedBy: 1, raisedAt: -1 });
/** The SLA sweep. */
complaintSchema.index({ schoolId: 1, dueAt: 1, status: 1 });

/* Retention ---------------------------------------------------------------- */

/**
 * Refuse deletion of a safety record.
 *
 * `CLAUDE.md`: emergency and student-safety records must be retained and must
 * not be silently deleted. A non-safety query is ordinary data and may be
 * removed by a future retention job; a complaint about a child's safety or
 * about how a bus was driven is the account of an incident, and the moment it
 * becomes removable is the moment it becomes removable by whoever it is about.
 *
 * Queries check the filter rather than the documents: a `deleteMany` that
 * cannot prove it excludes safety records is refused outright, because
 * loading them to find out would make the guard depend on the thing it is
 * guarding.
 */
function refuseSafetyDeletion(next) {
  const filter = this.getFilter?.() ?? {};
  if (filter.isSafety === false) return next();

  return next(
    new Error(
      'Safety complaints are retained and cannot be deleted. Filter on isSafety: false to remove ordinary ones.',
    ),
  );
}

complaintSchema.pre('deleteOne', { query: true, document: false }, refuseSafetyDeletion);
complaintSchema.pre('deleteMany', refuseSafetyDeletion);
complaintSchema.pre('findOneAndDelete', refuseSafetyDeletion);

/** A document-level `remove()` has no filter to inspect, so it asks itself. */
complaintSchema.pre('deleteOne', { document: true, query: false }, function refuse(next) {
  if (!this.isSafety) return next();
  return next(new Error('Safety complaints are retained and cannot be deleted.'));
});

/* ------------------------------------------------------------------------- */

/** Set once, from the category it was raised under. */
complaintSchema.pre('validate', function markSafety(next) {
  if (this.isNew) this.isSafety = isSafetyComplaint(this.category);
  next();
});

complaintSchema.virtual('isOpen').get(function isOpen() {
  return this.status !== INCIDENT_STATUS.RESOLVED && this.status !== INCIDENT_STATUS.CLOSED;
});

complaintSchema.virtual('isOverdue').get(function isOverdue() {
  return Boolean(this.dueAt) && this.isOpen && this.dueAt < new Date();
});

export const Complaint = mongoose.model('Complaint', complaintSchema);
export default Complaint;
