/**
 * Caretaker — the bus attendant who owns the student manifest.
 *
 * Boarding and offboarding are recorded by this person, not the driver
 * (docs/RBAC.md). In practice they are also the adult a child speaks to, so the
 * record carries the training and verification fields a school needs to
 * evidence that.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';
import { staffFields, applyStaffIndexes } from './shared/staffFields.js';

const { Schema } = mongoose;

const caretakerSchema = new Schema(
  {
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.CARETAKER),
    },

    ...staffFields(),

    policeVerifiedOn: Date,
    policeVerificationExpiresOn: { type: Date, index: true },

    /** Child-safeguarding and first-aid training, with expiry where applicable. */
    trainingCompletedOn: Date,
    firstAidCertifiedOn: Date,
    firstAidExpiresOn: Date,
  },
  { timestamps: true, collection: 'caretakers', toJSON: { virtuals: true } },
);

applyStaffIndexes(caretakerSchema);

export const Caretaker = mongoose.model('Caretaker', caretakerSchema);
export default Caretaker;
