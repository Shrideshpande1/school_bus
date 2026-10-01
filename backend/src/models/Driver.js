/**
 * Driver.
 *
 * Operates the vehicle, and deliberately cannot record student attendance — see
 * docs/RBAC.md. The separation is a safety rule: a driver working a manifest is
 * a driver not watching the road.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';
import { staffFields, applyStaffIndexes } from './shared/staffFields.js';

const { Schema } = mongoose;

const driverSchema = new Schema(
  {
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.DRIVER),
    },

    ...staffFields(),

    licenceNumber: { type: String, trim: true, uppercase: true, maxlength: 40, select: false },
    licenceExpiresOn: { type: Date, index: true },
    licenceClasses: { type: [String], default: [] },

    /** Years behind the wheel, used when assigning long or difficult routes. */
    experienceYears: { type: Number, min: 0, max: 60 },

    policeVerifiedOn: Date,
    policeVerificationExpiresOn: Date,
    medicalCheckedOn: Date,
    medicalExpiresOn: Date,
  },
  { timestamps: true, collection: 'drivers', toJSON: { virtuals: true } },
);

applyStaffIndexes(driverSchema);
driverSchema.index({ schoolId: 1, licenceExpiresOn: 1 });

export const Driver = mongoose.model('Driver', driverSchema);
export default Driver;
