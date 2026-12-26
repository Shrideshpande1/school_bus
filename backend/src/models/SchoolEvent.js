/**
 * SchoolEvent — annual day, sports day, a parents' meeting, a class trip.
 *
 * Distinct from an announcement, which is a *message*. An event is a dated
 * thing that exists whether or not anybody was told about it, and a parent
 * looking at next month wants it on a calendar rather than buried in an inbox
 * from three weeks ago.
 *
 * The two are linked rather than merged: publishing an event can raise an
 * announcement about it, and the announcement carries `eventOn` so it reads
 * sensibly on its own.
 */
import mongoose from 'mongoose';
import { EVENT_KIND } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const schoolEventSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.EVENT),
    },

    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 2000 },

    kind: {
      type: String,
      enum: Object.values(EVENT_KIND),
      default: EVENT_KIND.OTHER,
      index: true,
    },

    /**
     * A date, with an optional second date for something that runs over more
     * than one day. `endsOn` null means "one day", not "forever".
     */
    startsOn: { type: Date, required: true, index: true },
    endsOn: { type: Date, default: null },

    /** `HH:mm` in the school's clock, like a timetable period. Optional. */
    startTime: { type: String, match: TIME },
    endTime: { type: String, match: TIME },

    venue: { type: String, trim: true, maxlength: 160 },

    /**
     * Who it concerns. Empty means the whole school.
     *
     * Classes only, not the full announcement audience: an event belongs to a
     * part of the school, and "the crew of bus 3" is not a part of a school
     * in the way a class is.
     */
    classIds: { type: [{ type: Schema.Types.ObjectId, ref: 'SchoolClass' }], default: [] },

    /**
     * Whether buses run differently that day. The transport desk reads this;
     * it is the reason an event is not purely a calendar entry.
     */
    affectsTransport: { type: Boolean, default: false },
    transportNote: { type: String, trim: true, maxlength: 300 },

    isActive: { type: Boolean, default: true, index: true },

    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, maxlength: 160 },
  },
  { timestamps: true, collection: 'schoolEvents' },
);

/** The calendar read: this school's events in a date window. */
schoolEventSchema.index({ schoolId: 1, startsOn: 1, isActive: 1 });

export const SchoolEvent = mongoose.model('SchoolEvent', schoolEventSchema);
export default SchoolEvent;
