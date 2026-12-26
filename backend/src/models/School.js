/**
 * School — the tenant (ADR-002).
 *
 * Every school-owned record in the system carries this document's `_id` as
 * `schoolId`. It is the boundary that keeps one school's children invisible to
 * another's, so nothing here is incidental.
 */
import mongoose from 'mongoose';
import { SCHOOL_STATUS } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';
import { optionalPoint } from './shared/pointSchema.js';

const { Schema } = mongoose;

const contactSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 20 },
    designation: { type: String, trim: true, maxlength: 80 },
  },
  { _id: false },
);

const schoolSchema = new Schema(
  {
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.SCHOOL),
    },

    name: { type: String, required: true, trim: true, maxlength: 160 },
    /** URL-safe short name, used for tenant-aware login hints. */
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, 'Slug must be lowercase alphanumeric with hyphens.'],
    },

    status: {
      type: String,
      enum: Object.values(SCHOOL_STATUS),
      default: SCHOOL_STATUS.TRIAL,
      index: true,
    },

    address: {
      line1: { type: String, trim: true, maxlength: 200 },
      line2: { type: String, trim: true, maxlength: 200 },
      city: { type: String, trim: true, maxlength: 80 },
      state: { type: String, trim: true, maxlength: 80 },
      postalCode: { type: String, trim: true, maxlength: 16 },
      country: { type: String, trim: true, maxlength: 80, default: 'India' },
    },

    /** The school campus itself: trips start and end here. Optional until set up. */
    location: optionalPoint(),

    primaryContact: contactSchema,
    /** Rung when an emergency is raised on one of this school's buses. */
    emergencyContact: contactSchema,

    timezone: { type: String, default: 'Asia/Kolkata', maxlength: 64 },
    locale: { type: String, default: 'en-IN', maxlength: 16 },

    settings: {
      /** Crews must complete the vehicle checklist before a trip can start. */
      requireVehicleChecklist: { type: Boolean, default: true },
      /** Notify parents when the bus enters their child's stop geofence. */
      notifyOnStopApproach: { type: Boolean, default: true },
      /** Minutes before arrival at which the approach notification fires. */
      stopApproachMinutes: { type: Number, default: 5, min: 1, max: 30 },
      /** Parents may see a route deviation, phrased factually. */
      notifyParentsOnDeviation: { type: Boolean, default: true },
      /**
       * Completing a trip with students still ONBOARD always requires an
       * authorized override. This only decides who may grant it; it can never
       * be switched off (docs/WORKFLOWS.md §6).
       */
      reconciliationOverrideRequiresAdmin: { type: Boolean, default: true },
      /** Days of detailed GPS history retained for this school. */
      locationRetentionDays: { type: Number, default: 30, min: 1, max: 365 },
      /**
       * Hours a school gives itself to answer a parent's query (`SC-30`).
       *
       * Two working days by default. Frozen onto each complaint as `dueAt`
       * when it is raised, so shortening the window does not retrospectively
       * make last week's queue look late.
       */
      complaintResponseHours: { type: Number, default: 48, min: 1, max: 720 },
    },

    /**
     * Plan-driven capability switches. Billing is out of scope for this phase,
     * so everything defaults on; the shape is here so enabling billing later
     * does not require a migration.
     */
    features: {
      liveTracking: { type: Boolean, default: true },
      routeDeviation: { type: Boolean, default: true },
      emergencyAlerts: { type: Boolean, default: true },
      contractorPortal: { type: Boolean, default: true },
      advancedReports: { type: Boolean, default: false },
      whatsappNotifications: { type: Boolean, default: false },
    },

    suspendedAt: Date,
    suspendedReason: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: 'schools' },
);

schoolSchema.index({ location: '2dsphere' }, { sparse: true });
schoolSchema.index({ status: 1, name: 1 });

/** A suspended or cancelled school may be read by support, but not operated. */
schoolSchema.methods.isOperational = function isOperational() {
  return this.status === SCHOOL_STATUS.ACTIVE || this.status === SCHOOL_STATUS.TRIAL;
};

export const School = mongoose.model('School', schoolSchema);
export default School;
