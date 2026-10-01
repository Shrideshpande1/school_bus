/**
 * Fields shared by Driver and Caretaker.
 *
 * `docs/DATABASE.md` lists `drivers` and `caretakers` as separate collections
 * and they stay separate — they are queried, assigned and reported on
 * independently, and the same person is rarely both. But roughly nine tenths of
 * their fields are identical employment and contact data, so that part is
 * defined once here.
 *
 * Document expiry (licence, police verification, medical) is modelled now even
 * though the alerting is a later milestone, because retrofitting dates onto
 * existing records is worse than carrying unused fields.
 */
import mongoose from 'mongoose';
import { BUS_OWNERSHIP } from '../../constants/domain.js';

const { Schema } = mongoose;

/** A document with an expiry date, e.g. a driving licence. */
export const expiringDocumentSchema = new Schema(
  {
    kind: { type: String, required: true, maxlength: 60 },
    number: { type: String, trim: true, maxlength: 80 },
    issuedOn: Date,
    expiresOn: { type: Date, index: true },
    /** Private storage key, never a public URL (docs/SECURITY.md). */
    fileKey: { type: String, maxlength: 300 },
    verifiedAt: Date,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true, timestamps: true },
);

export const staffFields = () => ({
  schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

  /**
   * Set when this person is employed by a contractor rather than the school.
   * Mirrors the bus ownership model: null means the school employs them directly.
   */
  contractorId: { type: Schema.Types.ObjectId, ref: 'Contractor', default: null, index: true },
  employmentType: {
    type: String,
    enum: Object.values(BUS_OWNERSHIP),
    default: BUS_OWNERSHIP.SCHOOL,
  },

  firstName: { type: String, required: true, trim: true, maxlength: 80 },
  lastName: { type: String, trim: true, maxlength: 80, default: '' },

  /**
   * The crew's own number. Never exposed to parents — docs/SECURITY.md and the
   * product brief both call for contact through an approved channel instead.
   */
  phone: { type: String, trim: true, maxlength: 20 },
  alternatePhone: { type: String, trim: true, maxlength: 20 },

  /** Optional: a crew member may have no login, only a record. */
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },

  employeeCode: { type: String, trim: true, maxlength: 40 },
  joinedOn: Date,

  emergencyContact: {
    name: { type: String, trim: true, maxlength: 120 },
    relationship: { type: String, trim: true, maxlength: 60 },
    phone: { type: String, trim: true, maxlength: 20 },
  },

  documents: { type: [expiringDocumentSchema], default: [] },

  photoKey: { type: String, maxlength: 300 },

  isActive: { type: Boolean, default: true, index: true },
  deactivatedAt: Date,
  deactivatedReason: { type: String, maxlength: 500 },

  notes: { type: String, maxlength: 2000 },
});

/** Index set every staff collection needs. */
export const applyStaffIndexes = (schema) => {
  schema.index({ schoolId: 1, isActive: 1 });
  schema.index({ schoolId: 1, contractorId: 1 });
  schema.index({ schoolId: 1, lastName: 1, firstName: 1 });
  schema.index({ userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } });

  schema.virtual('fullName').get(function fullName() {
    return [this.firstName, this.lastName].filter(Boolean).join(' ');
  });

  /** Documents expiring within `days`, soonest first. Drives the expiry dashboard. */
  schema.methods.expiringDocuments = function expiringDocuments(days = 30) {
    const cutoff = new Date(Date.now() + days * 86_400_000);
    return (this.documents ?? [])
      .filter((d) => d.expiresOn && d.expiresOn <= cutoff)
      .sort((a, b) => a.expiresOn - b.expiresOn);
  };

  return schema;
};

export default staffFields;
