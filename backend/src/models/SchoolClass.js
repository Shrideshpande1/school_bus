/**
 * Class and section, e.g. "5" and "5-A".
 *
 * Named `SchoolClass` because `Class` is a reserved word in JavaScript and
 * `new Class()` would not parse. The collection keeps the plain name.
 *
 * Sections are embedded rather than a separate collection: they are never
 * queried independently of their class, and there are a handful per class.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const sectionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 20 },
    classTeacherId: { type: Schema.Types.ObjectId, ref: 'Teacher', default: null },
    room: { type: String, trim: true, maxlength: 40 },
  },
  { _id: true },
);

const schoolClassSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.CLASS),
    },

    /** Display name: "5", "Nursery", "XII". */
    name: { type: String, required: true, trim: true, maxlength: 40 },

    /**
     * Numeric rank for ordering. "Nursery" before "1" before "12" cannot be
     * done by sorting the name, and every class list needs that order.
     */
    level: { type: Number, required: true, min: -5, max: 15 },

    sections: { type: [sectionSchema], default: [] },

    academicYear: { type: String, trim: true, maxlength: 20 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, collection: 'classes' },
);

schoolClassSchema.index({ schoolId: 1, name: 1, academicYear: 1 }, { unique: true });
schoolClassSchema.index({ schoolId: 1, level: 1 });

export const SchoolClass = mongoose.model('SchoolClass', schoolClassSchema);
export default SchoolClass;
