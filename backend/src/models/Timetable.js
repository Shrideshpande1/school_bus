/**
 * Timetable — one class's week.
 *
 * Owned by the class's teacher, read by that class's parents. The school
 * office can see and correct them, but it is the teacher who knows what their
 * Wednesday looks like.
 *
 * **A revision is a new document, not an edit.** Publishing a second
 * timetable for a class supersedes the first rather than overwriting it, so a
 * parent who learns on Tuesday that games moved can be shown that it moved,
 * and the office can answer "what was Monday's timetable in August". Editing
 * in place would make that history unrecoverable for the sake of saving one
 * row a term.
 *
 * Times are stored as `HH:mm` strings in the school's own clock, not as
 * Dates. A period is "09:40 every Wednesday", which is not an instant and has
 * no timezone of its own; turning it into one would make the timetable shift
 * when the school's offset changed.
 */
import mongoose from 'mongoose';
import { WEEKDAY } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/** `HH:mm`, 24-hour. Validated here so a bad one cannot reach a parent. */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const periodSchema = new Schema(
  {
    day: { type: String, enum: Object.values(WEEKDAY), required: true },
    /** Period number within the day. 1-based, because that is how it is said. */
    order: { type: Number, required: true, min: 1, max: 20 },
    startTime: { type: String, required: true, match: TIME },
    endTime: { type: String, required: true, match: TIME },
    subject: { type: String, required: true, trim: true, maxlength: 80 },
    /** Free text: the teacher taking it may not have an account. */
    teacherName: { type: String, trim: true, maxlength: 120 },
    room: { type: String, trim: true, maxlength: 40 },
    /** Break, lunch, assembly — shown, but not a lesson. */
    isBreak: { type: Boolean, default: false },
  },
  { _id: false },
);

const timetableSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.TIMETABLE),
    },

    classId: { type: Schema.Types.ObjectId, ref: 'SchoolClass', required: true, index: true },
    /** Null means the whole class; a section id narrows it to one. */
    sectionId: { type: Schema.Types.ObjectId, default: null },

    academicYear: { type: String, trim: true, maxlength: 20 },

    periods: { type: [periodSchema], default: [] },

    /** 1, then 2, then 3. What a parent sees when it says "revision 3". */
    version: { type: Number, default: 1, min: 1 },

    /**
     * Set when a newer version takes over. The current timetable for a class
     * is the one where this is null — which is also the partial index below.
     */
    supersededAt: { type: Date, default: null },
    supersededBy: { type: Schema.Types.ObjectId, ref: 'Timetable', default: null },

    /** What changed, for the parent reading the second version. */
    changeNote: { type: String, trim: true, maxlength: 300 },

    publishedAt: { type: Date, default: () => new Date() },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, maxlength: 160 },
  },
  { timestamps: true, collection: 'timetables' },
);

/**
 * One current timetable per class and section.
 *
 * Partial, on `supersededAt: null`: superseded versions pile up under the
 * same class by design, and a plain unique index would refuse the second
 * publication rather than allowing the history this model exists for.
 */
timetableSchema.index(
  { schoolId: 1, classId: 1, sectionId: 1 },
  { unique: true, partialFilterExpression: { supersededAt: null } },
);

/** The history read: every version of one class's timetable, newest first. */
timetableSchema.index({ schoolId: 1, classId: 1, version: -1 });

export const Timetable = mongoose.model('Timetable', timetableSchema);
export default Timetable;
