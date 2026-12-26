/**
 * Package — what a school actually buys (`SA-18`).
 *
 * A named package, priced per year, offered on one-, two- and three-year
 * terms with a discount that falls out of the term. The discount is part of
 * the catalogue rather than typed per sale, which is what stops two schools
 * on the same package being quoted different numbers because two people did
 * the arithmetic differently.
 *
 * **Editing a package must not rewrite history.** A subscription sold last
 * March was sold at last March's price, and a catalogue edit in October
 * cannot be allowed to restate it — so `Subscription` stores a snapshot of
 * the terms it was sold at, and nothing joins back to this collection to
 * work out what was owed. This model is the shop window; the subscription is
 * the receipt.
 *
 * Platform-owned: there is no `schoolId`. A package is sold *to* schools and
 * belongs to none of them.
 */
import mongoose from 'mongoose';
import {
  BILLING_CURRENCY,
  SUBSCRIPTION_TERM,
  TERM_YEARS,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';
import { priceForTerm } from '../utils/money.js';

const { Schema } = mongoose;

/** One buyable term of a package. */
const termOptionSchema = new Schema(
  {
    term: { type: String, enum: Object.values(SUBSCRIPTION_TERM), required: true },
    /**
     * Percentage off the gross for committing to this term. Two decimal
     * places, because sales agreements say things like 7.5%.
     */
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
  },
  { _id: false },
);

const packageSchema = new Schema(
  {
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.PACKAGE),
    },

    name: { type: String, required: true, trim: true, maxlength: 80 },
    /** Stable, lowercase, used in reports and never shown to buy a thing by. */
    code: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
    description: { type: String, maxlength: 1000 },

    currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },

    /**
     * Integer paise. See `utils/money.js` — a rupee figure in a float is a
     * rounding error waiting for an auditor.
     */
    pricePerYearPaise: { type: Number, required: true, min: 0 },

    /** Charged once on the first term. Zero for most packages. */
    setupFeePaise: { type: Number, default: 0, min: 0 },

    terms: {
      type: [termOptionSchema],
      default: () => [{ term: SUBSCRIPTION_TERM.ONE_YEAR, discountPercent: 0 }],
      validate: {
        validator: (list) => Array.isArray(list) && list.length > 0,
        message: 'A package has to be buyable on at least one term.',
      },
    },

    /**
     * Seat limits (`SA-10`).
     *
     * `null` is unlimited — the absence of a limit, which is a different
     * statement from a limit of zero and has to stay distinguishable.
     */
    limits: {
      maxStudents: { type: Number, default: null, min: 0 },
      maxBuses: { type: Number, default: null, min: 0 },
      maxStaff: { type: Number, default: null, min: 0 },
    },

    /**
     * Which of `School.features` this package switches on.
     *
     * Those six flags have existed since M2 and were read by nothing. A
     * package is what turns them on, and `entitlementService` is what makes
     * them bite.
     */
    features: {
      liveTracking: { type: Boolean, default: true },
      routeDeviation: { type: Boolean, default: true },
      emergencyAlerts: { type: Boolean, default: true },
      contractorPortal: { type: Boolean, default: false },
      advancedReports: { type: Boolean, default: false },
      whatsappNotifications: { type: Boolean, default: false },
    },

    /** How long a trial on this package runs, in days. */
    trialDays: { type: Number, default: 30, min: 0, max: 365 },

    /**
     * This package *is* the trial (`SA-24`).
     *
     * A trial needs to be a row in the catalogue rather than a checkbox on
     * the sale, because a school browsing the shop window has to be able to
     * see it and start it — and because what a trial includes is a product
     * decision ("everything, for a week") that belongs next to the packages
     * it is trying to sell. `pricePerYearPaise` is ignored on one of these:
     * a trial is priced at nothing by construction, never by somebody
     * remembering to type a zero.
     */
    isTrial: { type: Boolean, default: false, index: true },

    /**
     * Shown to schools in their own catalogue.
     *
     * Off makes a package sellable by the platform but invisible to buyers —
     * a negotiated rate for one school should not appear in everybody's list
     * of things to ask for.
     */
    isPublic: { type: Boolean, default: true },

    /**
     * Withdrawn rather than deleted.
     *
     * Schools are still on it. Removing the row would leave their
     * subscriptions pointing at nothing, and the subscription's own snapshot
     * is what makes that survivable rather than desirable.
     */
    isActive: { type: Boolean, default: true, index: true },

    /** Shown first in the catalogue, and the one a new school lands on. */
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'packages' },
);

packageSchema.index({ code: 1 }, { unique: true });
packageSchema.index({ isActive: 1, sortOrder: 1 });

/**
 * What this package costs on a term, right now.
 *
 * Used to quote. The answer is copied onto the subscription at the moment of
 * sale, never recomputed from here afterwards.
 */
packageSchema.methods.quote = function quote(term) {
  const option = this.terms.find((t) => t.term === term);
  if (!option) return null;

  const years = TERM_YEARS[term];
  const { grossPaise, netPaise } = priceForTerm({
    pricePerYearPaise: this.pricePerYearPaise,
    years,
    discountPercent: option.discountPercent,
  });

  return {
    term,
    years,
    discountPercent: option.discountPercent,
    pricePerYearPaise: this.pricePerYearPaise,
    grossPaise,
    netPaise,
    setupFeePaise: this.setupFeePaise,
    currency: this.currency,
  };
};

export const Package = mongoose.model('Package', packageSchema);
export default Package;
