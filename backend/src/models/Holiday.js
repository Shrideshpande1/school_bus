/**
 * Holiday — a day the school is not open.
 *
 * Two readers, and the second is the reason this is a collection rather than
 * a field on a calendar screen:
 *
 *   a **parent**, who wants to know the school is shut on Friday;
 *
 *   the **trip generator**, which must not create tomorrow's runs for a day
 *   nobody is travelling. Until now it had no way to know, so a declared
 *   holiday still produced eight trips, eight manifests and a reconciliation
 *   alert for every child who did not board a bus that never ran.
 *
 * `affectsTransport` keeps those two apart. An exam day for one year group is
 * a holiday on the calendar and an ordinary morning for the buses, and
 * conflating them would cancel everybody's transport.
 *
 * Dates are stored at UTC midnight, the same convention `Trip.serviceDate`
 * uses, so "is this service date a holiday" is an equality test rather than a
 * range comparison that has to reason about the school's offset.
 */
import mongoose from 'mongoose';
import { HOLIDAY_KIND } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const holidaySchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.HOLIDAY),
    },

    name: { type: String, required: true, trim: true, maxlength: 160 },
    note: { type: String, trim: true, maxlength: 500 },

    kind: {
      type: String,
      enum: Object.values(HOLIDAY_KIND),
      default: HOLIDAY_KIND.SCHOOL,
    },

    /**
     * A single day, or the first of a run.
     *
     * A vacation is stored as one record with `date`…`endDate` rather than as
     * forty rows, because it is one decision and is withdrawn as one.
     */
    date: { type: Date, required: true, index: true },
    endDate: { type: Date, default: null },

    /** See the note above. The buses do not always stop. */
    affectsTransport: { type: Boolean, default: true },

    academicYear: { type: String, trim: true, maxlength: 20 },

    isActive: { type: Boolean, default: true, index: true },

    declaredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, maxlength: 160 },
  },
  { timestamps: true, collection: 'holidays' },
);

/** The two reads: the calendar window, and "is this date a holiday". */
holidaySchema.index({ schoolId: 1, date: 1, isActive: 1 });

export const Holiday = mongoose.model('Holiday', holidaySchema);
export default Holiday;
