/**
 * CrewMessage — what the crew told people about a run (`CA-08`, `CA-10`,
 * `CA-11`).
 *
 * The notification fan-out already delivers; this is the record of *what was
 * said*. A parent who complains that they were never told the bus would be
 * forty minutes late, and a caretaker who says they sent word at 07:50, are
 * both describing the same moment, and a per-recipient notification row is a
 * poor place to settle it — notifications are read, dismissed and eventually
 * cleaned up.
 *
 * **The audience is stored, not the recipients' identities.** `TRIP_PARENTS`
 * means "the guardians of the children on this run", resolved from the
 * manifest at the moment of sending and counted. Freezing the count rather
 * than the list keeps the record meaningful without turning every message
 * into a copy of the manifest.
 *
 * **Nobody learns a phone number.** That is the whole of "approved channels":
 * the message travels through the notification pipeline, the reply comes back
 * as a query (`PA-09`), and neither side is ever given the other's contact
 * details.
 */
import mongoose from 'mongoose';
import { CREW_MESSAGE_AUDIENCE, CREW_MESSAGE_KIND } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const crewMessageSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.CREW_MESSAGE),
    },

    /** Always about a trip. There is no crew message that is not. */
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', default: null, index: true },

    kind: {
      type: String,
      enum: Object.values(CREW_MESSAGE_KIND),
      required: true,
      default: CREW_MESSAGE_KIND.OTHER,
    },

    audiences: {
      type: [{ type: String, enum: Object.values(CREW_MESSAGE_AUDIENCE) }],
      required: true,
      validate: {
        validator: (list) => Array.isArray(list) && list.length > 0,
        message: 'A message has to be addressed to somebody.',
      },
    },

    /** The wording the service built, as it was delivered. */
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, required: true, maxlength: 1000 },

    /** The crew member's own words, if they added any. */
    note: { type: String, trim: true, maxlength: 400 },

    /** Minutes, for a lateness message. Null when it does not apply. */
    delayMinutes: { type: Number, min: 1, max: 600, default: null },

    /**
     * The child a `CHILD_NOT_AT_STOP` message is about.
     *
     * Named so the class teacher's copy can say which child, and so the
     * office can find the message again from the child's record. The parents'
     * copy is sent only to that child's guardians, never to the whole run.
     */
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', default: null, index: true },

    sentBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sentByName: { type: String, maxlength: 160 },
    sentByRole: { type: String, maxlength: 40 },

    /**
     * How many accounts it actually reached, per audience.
     *
     * Named fields rather than a `Map`. A Mongoose Map survives `toObject()`
     * as a Map, and `JSON.stringify` renders one as `{}` — so the counts
     * reached the database correctly and arrived at every client empty. Three
     * audiences is a small enough list to spell out, and a fourth should be a
     * deliberate edit here anyway.
     */
    reach: {
      TRIP_PARENTS: { type: Number, default: 0, min: 0 },
      CLASS_TEACHERS: { type: Number, default: 0, min: 0 },
      OFFICE: { type: Number, default: 0, min: 0 },
    },

    sentAt: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { timestamps: true, collection: 'crewMessages' },
);

/* Indexes ------------------------------------------------------------------ */

/** Everything said on one run, in order. */
crewMessageSchema.index({ schoolId: 1, tripId: 1, sentAt: -1 });
/** The office's view: what crews have been telling families lately. */
crewMessageSchema.index({ schoolId: 1, sentAt: -1 });

/* Retention ---------------------------------------------------------------- */

/**
 * Not deletable.
 *
 * This is the account of what a school told a family about a journey their
 * child was on. `CLAUDE.md` keeps student-safety records; a message saying
 * "we are forty minutes late and your child is on board" is one of those in
 * everything but name, and the moment it can be removed is the moment it can
 * be removed by whoever sent it.
 */
const refuseDeletion = function refuse(next) {
  next(new Error('Crew messages are retained and cannot be deleted.'));
};

crewMessageSchema.pre('deleteOne', { query: true, document: false }, refuseDeletion);
crewMessageSchema.pre('deleteOne', { document: true, query: false }, refuseDeletion);
crewMessageSchema.pre('deleteMany', refuseDeletion);
crewMessageSchema.pre('findOneAndDelete', refuseDeletion);

export const CrewMessage = mongoose.model('CrewMessage', crewMessageSchema);
export default CrewMessage;
