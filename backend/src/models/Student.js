/**
 * Student.
 *
 * Note what is *not* here: no `busId`, no `routeId`, no `pickupStopId`. Which
 * bus a child travels on is a TransportAssignment with effective dates
 * (ADR-005), because children change buses mid-year and overwriting a field
 * would destroy the history a school needs when asked where a child was on a
 * given morning.
 *
 * Data minimisation is a requirement here, not a preference. docs/SECURITY.md:
 * store the minimum necessary, and keep sensitive fields behind an explicit
 * read. Anything that could harm a child if disclosed is `select: false`, so a
 * careless `Student.find()` cannot put it in a list response.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/**
 * Someone a parent has authorised to collect their child.
 *
 * Deliberately modelled as a record rather than a free-text note: at drop-off a
 * caretaker needs to check a name against something, and a note is not
 * checkable. Verification by QR or OTP comes later; this is the data it needs.
 */
const authorizedPickupSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    relationship: { type: String, trim: true, maxlength: 60 },
    phone: { type: String, trim: true, maxlength: 20 },
    photoKey: { type: String, maxlength: 300 },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    isActive: { type: Boolean, default: true },
  },
  { _id: true, timestamps: true },
);

const studentSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.STUDENT),
    },

    /** The school's own roll number. Unique within the school. */
    admissionNumber: { type: String, required: true, trim: true, maxlength: 40 },

    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, trim: true, maxlength: 80, default: '' },

    classId: { type: Schema.Types.ObjectId, ref: 'SchoolClass', required: true, index: true },
    sectionId: { type: Schema.Types.ObjectId, default: null },

    /**
     * Guardians, as User documents with the PARENT role. The authoritative link
     * is `User.childStudentIds`; this is the reverse for reading a student's
     * family without a second query. `studentService` keeps the two in step.
     */
    parentUserIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },

    dateOfBirth: { type: Date, select: false },
    gender: { type: String, enum: ['MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED'], default: 'UNSPECIFIED' },

    photoKey: { type: String, maxlength: 300, select: false },

    /**
     * Safety information a caretaker may need in an emergency — an allergy, a
     * condition, a mobility need. `select: false` so it is read deliberately and
     * the access is auditable, never swept up in a list.
     */
    medicalNotes: { type: String, maxlength: 1000, select: false },
    /** e.g. "Must be handed to an adult", "Travels with sibling in class 2-B". */
    transportInstructions: { type: String, maxlength: 500 },

    authorizedPickups: { type: [authorizedPickupSchema], default: [], select: false },

    /** Who the school rings first. Not shown to crew unless an incident is open. */
    emergencyContact: {
      name: { type: String, trim: true, maxlength: 120 },
      relationship: { type: String, trim: true, maxlength: 60 },
      phone: { type: String, trim: true, maxlength: 20 },
    },

    /**
     * Whether the child uses school transport at all. A day scholar who walks
     * home still has a student record; they simply have no assignment.
     */
    usesTransport: { type: Boolean, default: true, index: true },

    isActive: { type: Boolean, default: true, index: true },
    leftOn: Date,
  },
  {
    timestamps: true,
    collection: 'students',
    toJSON: {
      virtuals: true,
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  },
);

/* Indexes ------------------------------------------------------------------ */

studentSchema.index({ schoolId: 1, admissionNumber: 1 }, { unique: true });
studentSchema.index({ schoolId: 1, classId: 1, sectionId: 1 });
studentSchema.index({ schoolId: 1, isActive: 1, usesTransport: 1 });
studentSchema.index({ schoolId: 1, lastName: 1, firstName: 1 });
studentSchema.index({ parentUserIds: 1 });

studentSchema.virtual('fullName').get(function fullName() {
  return [this.firstName, this.lastName].filter(Boolean).join(' ');
});

export const Student = mongoose.model('Student', studentSchema);
export default Student;
