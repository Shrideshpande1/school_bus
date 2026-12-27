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
import { addressSchema, LOCATION_SOURCE } from './shared/addressSchema.js';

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

    /** The campus address, in the words a driver would be given. */
    address: { type: addressSchema, default: () => ({}) },

    /**
     * The campus itself: the point every run begins and ends at.
     *
     * A morning collects A, B, C … and finishes here; an afternoon leaves
     * here and works the same list backwards. Everything that measures a run
     * against the map — the school stop on a route, how far a child's home is
     * from the stop they were given — is measured from this.
     *
     * Optional only until the school is set up: `dayReadiness` reports its
     * absence as a blocker, because a fleet with no campus point cannot be
     * checked against anything.
     */
    location: optionalPoint(),
    locationSource: { type: String, enum: Object.values(LOCATION_SOURCE), default: undefined },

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

      /**
       * Put the day's trips on the board without anybody asking.
       *
       * A trip had to be created before it could be started, which made every
       * school morning depend on somebody in the office remembering. Forget
       * once and the drivers open the app to an empty day: no manifest, no
       * attendance, no tracking for the parents — and the failure arrives at
       * half past six, when there is nobody to fix it.
       *
       * With this on, the trips for an operating day are provisioned from the
       * fleet's own defaults the first time anyone looks at that day. The
       * driver's job goes back to being one button.
       *
       * It is a setting rather than a rule because a school that builds its
       * rota by hand every evening would find trips it did not ask for, and
       * an unexpected trip is worse than a missing one: it carries a manifest
       * of real children.
       */
      autoCreateTrips: { type: Boolean, default: true },

      /**
       * The days buses run. 0 is Sunday, matching `Date#getUTCDay`.
       *
       * Monday to Friday by default. Indian schools commonly run a six-day
       * week, so this is the first thing a new tenant is likely to change,
       * which is why it is a list rather than a "weekends off" switch.
       *
       * Holidays are not expressed here. They are dated, they come from the
       * calendar, and `isTransportHoliday` already owns them.
       */
      operatingDays: {
        type: [Number],
        default: [1, 2, 3, 4, 5],
        validate: {
          validator: (days) =>
            Array.isArray(days) &&
            days.length > 0 &&
            days.length <= 7 &&
            days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) &&
            new Set(days).size === days.length,
          message: 'operatingDays must be a non-empty set of distinct weekdays, 0 (Sunday) to 6.',
        },
      },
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
