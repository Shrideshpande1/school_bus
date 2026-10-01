/**
 * Teacher.
 *
 * Sees their own classes and those students' transport status, and nothing else
 * — not other classes, not contractor commercials, not parent contact details
 * beyond what a class teacher needs (docs/RBAC.md).
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const teacherSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.TEACHER),
    },

    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, trim: true, maxlength: 80, default: '' },
    title: { type: String, trim: true, maxlength: 20 },

    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 20 },

    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    employeeCode: { type: String, trim: true, maxlength: 40 },

    /** Classes and sections this teacher is responsible for. */
    assignments: {
      type: [
        new Schema(
          {
            classId: { type: Schema.Types.ObjectId, ref: 'SchoolClass', required: true },
            sectionId: { type: Schema.Types.ObjectId, default: null },
            isClassTeacher: { type: Boolean, default: false },
          },
          { _id: false },
        ),
      ],
      default: [],
    },

    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, collection: 'teachers', toJSON: { virtuals: true } },
);

teacherSchema.index({ schoolId: 1, isActive: 1 });
teacherSchema.index({ schoolId: 1, 'assignments.classId': 1 });
teacherSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } });

teacherSchema.virtual('fullName').get(function fullName() {
  return [this.title, this.firstName, this.lastName].filter(Boolean).join(' ');
});

export const Teacher = mongoose.model('Teacher', teacherSchema);
export default Teacher;
