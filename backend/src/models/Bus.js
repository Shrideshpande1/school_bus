/**
 * Bus — a vehicle, not an account (ADR-003).
 *
 * A bus does not log in. Drivers, caretakers and devices come and go; the
 * vehicle identity does not. Tracking happens through Trip -> Device -> GPS
 * session, so replacing a caretaker's phone changes nothing about the bus.
 *
 * Ownership
 * ---------
 * `ownershipType` distinguishes a school-owned bus from a contractor's, and
 * `contractorId` is null for the former. Modelled this way from the start
 * because making `contractorId` mandatory would force a migration the first time
 * a school buys its own vehicle.
 */
import mongoose from 'mongoose';
import { BUS_OWNERSHIP, BUS_STATUS, CREW_MODE } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';
import { expiringDocumentSchema } from './shared/staffFields.js';

const { Schema } = mongoose;

const busSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    /** What appears in URLs and on screen. Never the ObjectId (ADR-017). */
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.BUS),
    },

    /** The number painted on the vehicle: "BUS-01". How staff refer to it. */
    fleetNumber: { type: String, required: true, trim: true, maxlength: 20 },

    ownershipType: {
      type: String,
      enum: Object.values(BUS_OWNERSHIP),
      required: true,
      default: BUS_OWNERSHIP.SCHOOL,
    },
    contractorId: { type: Schema.Types.ObjectId, ref: 'Contractor', default: null, index: true },

    /** Registration plate, e.g. MH-24-AB-1234. Stored uppercase without spaces. */
    registrationNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 20,
    },

    /**
     * Chassis number — the vehicle's permanent identity, unique across the
     * platform because a chassis cannot be in two schools at once. Never
     * exposed in a URL or a list response; it identifies the vehicle to
     * authorities and belongs behind an explicit read.
     */
    chassisNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 40,
      select: false,
    },

    engineNumber: { type: String, trim: true, uppercase: true, maxlength: 40, select: false },

    make: { type: String, trim: true, maxlength: 60 },
    model: { type: String, trim: true, maxlength: 60 },
    manufacturedYear: { type: Number, min: 1980, max: 2100 },
    colour: { type: String, trim: true, maxlength: 30 },

    /**
     * Seating capacity. Enforced against active transport assignments, so a
     * school cannot quietly put a forty-first child on a forty-seat bus
     * (docs/WORKFLOWS.md).
     */
    capacity: { type: Number, required: true, min: 1, max: 120 },

    status: {
      type: String,
      enum: Object.values(BUS_STATUS),
      default: BUS_STATUS.AVAILABLE,
      index: true,
    },

    /**
     * The route this bus normally runs. A trip records its own route, so this
     * is a default for creating trips rather than a statement of where the bus is.
     */
    defaultRouteId: { type: Schema.Types.ObjectId, ref: 'Route', default: null, index: true },

    /**
     * Whether this vehicle carries a caretaker at all.
     *
     * A declaration about the vehicle, not about today — which is why it lives
     * here and not on the trip. A minivan is a one-person vehicle every day it
     * runs, and a school should state that once rather than remember it every
     * morning. Each trip snapshots the value in force when it was created, so
     * converting a van to a two-crew bus in March does not restate January.
     */
    crewMode: {
      type: String,
      enum: Object.values(CREW_MODE),
      default: CREW_MODE.DRIVER_AND_CARETAKER,
      index: true,
    },

    /** Usual crew. A trip records who actually drove it. */
    defaultDriverId: { type: Schema.Types.ObjectId, ref: 'Driver', default: null },
    defaultCaretakerId: { type: Schema.Types.ObjectId, ref: 'Caretaker', default: null },

    /** RC, insurance, PUC, fitness, permit, tax. Expiry alerting is a later milestone. */
    documents: { type: [expiringDocumentSchema], default: [] },

    features: {
      hasGpsDevice: { type: Boolean, default: false },
      hasCamera: { type: Boolean, default: false },
      hasFirstAidKit: { type: Boolean, default: true },
      hasFireExtinguisher: { type: Boolean, default: true },
      isWheelchairAccessible: { type: Boolean, default: false },
    },

    photoKey: { type: String, maxlength: 300 },
    notes: { type: String, maxlength: 2000 },

    retiredAt: Date,
    retiredReason: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: 'buses' },
);

/* Indexes ------------------------------------------------------------------ */

/** Fleet numbers repeat across schools; within one they must not. */
busSchema.index({ schoolId: 1, fleetNumber: 1 }, { unique: true });
busSchema.index({ schoolId: 1, registrationNumber: 1 }, { unique: true });
/** A chassis belongs to one vehicle anywhere on the platform. */
busSchema.index({ chassisNumber: 1 }, { unique: true });
busSchema.index({ schoolId: 1, status: 1 });
busSchema.index({ schoolId: 1, contractorId: 1 });
busSchema.index({ schoolId: 1, defaultRouteId: 1 });

/* Invariants --------------------------------------------------------------- */

/**
 * Ownership and contractor must agree. Without this a bus could claim to be
 * contractor-owned with no contractor, and the contractor portal would show an
 * inconsistent fleet.
 */
busSchema.pre('validate', function enforceOwnership(next) {
  if (this.ownershipType === BUS_OWNERSHIP.CONTRACTOR && !this.contractorId) {
    return next(new Error('A contractor-owned bus requires a contractor.'));
  }
  if (this.ownershipType === BUS_OWNERSHIP.SCHOOL && this.contractorId) {
    return next(new Error('A school-owned bus must not have a contractor.'));
  }
  return next();
});

/**
 * A driver-only vehicle has no caretaker to name.
 *
 * Enforced on the record rather than only in the form, because the crew mode is
 * what grants the driver the manifest. Left to the form alone, a van could
 * carry both a `DRIVER_ONLY` mode and a caretaker, and then two people would
 * hold the same list with neither one owning it — exactly the ambiguity the
 * single-owner rule exists to prevent.
 */
busSchema.pre('validate', function enforceCrewMode(next) {
  if (this.crewMode === CREW_MODE.DRIVER_ONLY && this.defaultCaretakerId) {
    return next(
      new Error('A driver-only bus cannot have a caretaker. Clear the caretaker or change the crew mode.'),
    );
  }
  return next();
});

busSchema.virtual('label').get(function label() {
  return `${this.fleetNumber} (${this.registrationNumber})`;
});

/** True when this vehicle runs with no caretaker and the driver owns the manifest. */
busSchema.methods.isDriverOnly = function isDriverOnly() {
  return this.crewMode === CREW_MODE.DRIVER_ONLY;
};

/** A bus that can be put on a trip today. */
busSchema.methods.isOperable = function isOperable() {
  return [BUS_STATUS.AVAILABLE, BUS_STATUS.ASSIGNED, BUS_STATUS.IN_TRANSIT].includes(this.status);
};

export const Bus = mongoose.model('Bus', busSchema);
export default Bus;
