/**
 * PlatformSettings — the settings that belong to nobody's school (`SA-15`).
 *
 * `system_settings.manage` has existed since M2 and enforced nothing, because
 * there was nothing to manage: per-school settings live on `School`, and the
 * platform-wide ones had no home. This is that home.
 *
 * **A singleton, deliberately.** One document, fetched by a fixed key, rather
 * than a collection somebody could end up with two rows in. Two answers to
 * "what is the default trial length" is worse than none.
 */
import mongoose from 'mongoose';
import { BILLING_CURRENCY } from '../constants/domain.js';

const { Schema } = mongoose;

/** The only key this collection ever has. */
export const SETTINGS_KEY = 'platform';

const platformSettingsSchema = new Schema(
  {
    key: { type: String, default: SETTINGS_KEY, unique: true, immutable: true },

    /* Who the platform is, on a document --------------------------------- */

    platformName: { type: String, default: 'School Transport', maxlength: 120 },
    supportEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
    supportPhone: { type: String, trim: true, maxlength: 20 },

    /** Printed on every quotation and invoice. */
    billing: {
      legalName: { type: String, maxlength: 200 },
      address: { type: String, maxlength: 500 },
      taxId: { type: String, maxlength: 40 },
      currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },
      /** Default rate for a new document. A quotation stores its own. */
      defaultTaxRatePercent: { type: Number, default: 18, min: 0, max: 100 },
      /** How long an invoice is given before it is overdue. */
      paymentTermsDays: { type: Number, default: 30, min: 1, max: 180 },
      /** How long a quotation stands. */
      quotationValidDays: { type: Number, default: 30, min: 1, max: 365 },
      bankDetails: { type: String, maxlength: 1000 },
    },

    /* Defaults a new school inherits ------------------------------------- */

    defaults: {
      trialDays: { type: Number, default: 30, min: 0, max: 365 },
      /** Days before a term ends that somebody should be chasing a renewal. */
      renewalNoticeDays: { type: Number, default: 30, min: 1, max: 180 },
      graceDays: { type: Number, default: 14, min: 0, max: 180 },
    },

    /**
     * Platform-wide switches.
     *
     * `allowSelfSignup` is off: in this product a school is onboarded by the
     * platform, and a public signup form would create tenants nobody sold.
     */
    flags: {
      allowSelfSignup: { type: Boolean, default: false },
      /** Stops every write across every tenant. For a migration window. */
      maintenanceMode: { type: Boolean, default: false },
      maintenanceMessage: { type: String, maxlength: 500 },
    },

    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'platformSettings' },
);

/**
 * Read them, creating the row on first use.
 *
 * `upsert` rather than a seed step, so a fresh deployment and a migrated one
 * behave identically and nothing depends on having run a script.
 */
platformSettingsSchema.statics.current = function current() {
  return this.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $setOnInsert: { key: SETTINGS_KEY } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
};

export const PlatformSettings = mongoose.model('PlatformSettings', platformSettingsSchema);
export default PlatformSettings;
