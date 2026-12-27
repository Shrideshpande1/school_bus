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
import { placeSchema } from './shared/addressSchema.js';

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
     * Where the child is collected from and returned to.
     *
     * Its own field rather than a read-through to the parent's, because the
     * two are not always the same place and the difference is the one that
     * matters: a child who lives with a grandparent is collected there, while
     * the fee-paying parent lives across town. `studentService` copies the
     * parent's address in when a child is created and nothing else is given,
     * so the common case costs nobody a second form.
     *
     * `select: false`, with the rest of what could harm a child if disclosed.
     * A home address is exactly that: it is read deliberately, by somebody
     * holding `student.view`, and the read is auditable — never swept into a
     * list response.
     */
    homeAddress: { type: placeSchema, default: undefined, select: false },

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
/*
 * Sparse, because most of this collection has no point until a school fills
 * the addresses in, and a 2dsphere index over missing values is what the
 * comment in `shared/pointSchema.js` warns about. Used to answer "which stop
 * is nearest this child" and "which children are far from the stop they were
 * put on".
 */
studentSchema.index({ 'homeAddress.location': '2dsphere' }, { sparse: true });

studentSchema.virtual('fullName').get(function fullName() {
  return [this.firstName, this.lastName].filter(Boolean).join(' ');
});

export const Student = mongoose.model('Student', studentSchema);
export default Student;
