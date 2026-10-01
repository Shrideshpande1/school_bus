/**
 * Contractor — a transport vendor operating buses for a school.
 *
 * Scoped to one school. A company serving three schools has three contractor
 * records, because each school's commercial relationship, fleet and documents
 * are its own and must not be visible across the tenant boundary.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const contractorSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.CONTRACTOR),
    },

    name: { type: String, required: true, trim: true, maxlength: 160 },
    /** Trading or legal name, when it differs from the one staff use. */
    legalName: { type: String, trim: true, maxlength: 200 },

    contactPerson: { type: String, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },

    address: {
      line1: { type: String, trim: true, maxlength: 200 },
      city: { type: String, trim: true, maxlength: 80 },
      state: { type: String, trim: true, maxlength: 80 },
      postalCode: { type: String, trim: true, maxlength: 16 },
    },

    /** Commercial reference numbers. Not credentials, but not list data either. */
    registrationNumber: { type: String, trim: true, maxlength: 60, select: false },
    taxId: { type: String, trim: true, maxlength: 40, select: false },

    contractStartsOn: Date,
    contractEndsOn: { type: Date, index: true },

    isActive: { type: Boolean, default: true, index: true },
    deactivatedAt: Date,
    deactivatedReason: { type: String, maxlength: 500 },

    notes: { type: String, maxlength: 2000 },
  },
  { timestamps: true, collection: 'contractors' },
);

contractorSchema.index({ schoolId: 1, name: 1 }, { unique: true });
contractorSchema.index({ schoolId: 1, isActive: 1 });

export const Contractor = mongoose.model('Contractor', contractorSchema);
export default Contractor;
