/**
 * Subscription — one school, on one package, for one term (`SA-08`, `SA-09`,
 * `SA-19`).
 *
 * **It is the receipt, not a pointer at the shop window.** Everything needed
 * to say what this school owes and what it may use is copied here at the
 * moment of sale: the price, the discount, the limits, the features. A
 * catalogue edit in October cannot restate a subscription sold in March,
 * because nothing reads back through `packageId` to find out what was agreed.
 * The link is kept for reporting — "how many schools are on Standard" — and
 * for nothing that decides money or access.
 *
 * **A trial is a subscription**, not the absence of one. `School.status`
 * defaulted to `TRIAL` with nothing storing an end date, so a trial never
 * ended (`SA-09`); here it has `startsOn`, `endsOn` and a status like any
 * other, and appears in the same list as everything else — which is the only
 * way anybody notices one is about to run out.
 */
import mongoose from 'mongoose';
import {
  BILLING_CURRENCY,
  EXPIRY_ACTION,
  SUBSCRIPTION_STATUS,
  SUBSCRIPTION_TERM,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const subscriptionSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.SUBSCRIPTION),
    },

    /** For reporting only. Never read to decide price or entitlement. */
    packageId: { type: Schema.Types.ObjectId, ref: 'Package', default: null, index: true },

    /* The snapshot ---------------------------------------------------------- */

    /**
     * What was sold, as it was sold.
     *
     * Denormalised deliberately and completely. A reader answering "what does
     * this school pay, and what may it use" must never need a second
     * collection, because that second collection is editable.
     */
    packageName: { type: String, required: true, maxlength: 80 },
    packageCode: { type: String, required: true, maxlength: 40 },

    term: { type: String, enum: Object.values(SUBSCRIPTION_TERM), required: true },
    years: { type: Number, required: true, min: 1, max: 10 },

    /**
     * Was this term a trial?
     *
     * Recorded on the row rather than inferred from `status`, because the
     * question that matters is asked of a trial that has already finished —
     * "has this school had one before" — and by then the status says
     * `EXPIRED`, which an ordinary lapsed year says too. Without this field
     * the one-trial-per-school rule has nothing to read, and a school can
     * take a free week every week forever (`SA-24`).
     */
    isTrial: { type: Boolean, default: false, index: true },

    currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },
    pricePerYearPaise: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    /** Before the discount. Kept so an invoice can show what was saved. */
    grossPaise: { type: Number, required: true, min: 0 },
    /** What is actually owed for the term. */
    netPaise: { type: Number, required: true, min: 0 },
    setupFeePaise: { type: Number, default: 0, min: 0 },

    limits: {
      maxStudents: { type: Number, default: null },
      maxBuses: { type: Number, default: null },
      maxStaff: { type: Number, default: null },
    },

    features: {
      liveTracking: { type: Boolean, default: true },
      routeDeviation: { type: Boolean, default: true },
      emergencyAlerts: { type: Boolean, default: true },
      contractorPortal: { type: Boolean, default: false },
      advancedReports: { type: Boolean, default: false },
      whatsappNotifications: { type: Boolean, default: false },
    },

    /* The dates ------------------------------------------------------------- */

    status: {
      type: String,
      enum: Object.values(SUBSCRIPTION_STATUS),
      default: SUBSCRIPTION_STATUS.PENDING,
      required: true,
      index: true,
    },

    startsOn: { type: Date, required: true, index: true },
    /** Derived from the term at the moment of sale, then fixed. */
    endsOn: { type: Date, required: true, index: true },
    /**
     * When somebody should start the renewal conversation. Defaults to a
     * month before the end, because a school's finance office needs longer
     * than a week to raise a purchase order.
     */
    renewalDueOn: { type: Date, index: true },

    /** What happens when the term runs out (`SA-19`). Never deletion. */
    expiryAction: {
      type: String,
      enum: Object.values(EXPIRY_ACTION),
      default: EXPIRY_ACTION.GRACE,
    },
    graceDays: { type: Number, default: 14, min: 0, max: 180 },

    /** Stamped by the sweep so one subscription warns once per stage. */
    expiryNotifiedAt: Date,

    cancelledAt: Date,
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledReason: { type: String, maxlength: 500 },

    /** What this one replaced, so a renewal chain can be walked. */
    previousSubscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null },

    /**
     * The payment-gateway seam (`SA-16`, deferred by decision).
     *
     * Reserved now so that wiring a provider later is a service change rather
     * than a migration on a collection full of live subscriptions.
     */
    provider: {
      name: { type: String, maxlength: 40, default: null },
      customerRef: { type: String, maxlength: 120, default: null },
      subscriptionRef: { type: String, maxlength: 120, default: null },
    },

    soldBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, maxlength: 2000 },

    /**
     * `schoolId` while this term is running, absent otherwise. Carries the
     * index below, and nothing reads it directly.
     */
    liveFor: { type: Schema.Types.ObjectId, default: undefined },
  },
  { timestamps: true, collection: 'subscriptions' },
);

/* Indexes ------------------------------------------------------------------ */

/**
 * One live subscription per school.
 *
 * Partial, on the statuses that are actually running: a school's history of
 * expired and cancelled terms piles up underneath, and a plain unique index
 * would refuse the renewal rather than allowing the history.
 */
subscriptionSchema.index(
  { schoolId: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
    },
  },
);

/**
 * The one above does not actually say "one".
 *
 * `{ schoolId, status }` constrains the *pair*, so it permits a school to
 * hold one `TRIAL` **and** one `ACTIVE` at the same time — two answers to
 * "what may this school use", which is exactly what the comment above says
 * must not happen. A single field that is either the school or absent is the
 * only shape that means one, and `sparse` drops every finished term out of
 * it. Both indexes are kept: the first is additive history, this is the
 * invariant.
 */
subscriptionSchema.index(
  { liveFor: 1 },
  { unique: true, sparse: true, name: 'one_live_subscription_per_school' },
);

const isLiveStatus = (status) =>
  status === SUBSCRIPTION_STATUS.ACTIVE || status === SUBSCRIPTION_STATUS.TRIAL;

/** Keeps `liveFor` honest whatever changed the status. */
subscriptionSchema.pre('save', function syncLiveFor() {
  this.liveFor = isLiveStatus(this.status) ? this.schoolId : undefined;
});

/**
 * And the same for an update that never loads the document.
 *
 * The expiry sweep moves a thousand rows with `updateOne`, which does not
 * run `save` middleware. Without this the field would stay set on an expired
 * term and the school's *next* subscription would be refused by an index
 * defending an invariant that no longer applied — a renewal failing because
 * the thing it renews lapsed correctly.
 */
function syncLiveForOnUpdate(next) {
  const update = this.getUpdate() ?? {};
  const status = update.$set?.status ?? update.status;
  if (status === undefined) return next();

  if (isLiveStatus(status)) {
    // The school is only knowable from the filter here; an update that moves
    // a row *into* a live state has to name it, and `billingService` does.
    const schoolId = this.getFilter()?.schoolId ?? update.$set?.schoolId;
    if (schoolId) this.set('liveFor', schoolId);
    return next();
  }

  /*
   * `$unset`, written explicitly.
   *
   * `query.set('liveFor', undefined)` looks like it removes the field and
   * does not — the update is built and the key is simply dropped, so the
   * stale value survives. The row then still occupies the unique index and
   * the school's *next* subscription is refused with a duplicate key, which
   * surfaces three steps away as a confirmed payment that starts no term.
   */
  this.setUpdate({ ...update, $unset: { ...(update.$unset ?? {}), liveFor: '' } });
  return next();
}

subscriptionSchema.pre('updateOne', syncLiveForOnUpdate);
subscriptionSchema.pre('updateMany', syncLiveForOnUpdate);
subscriptionSchema.pre('findOneAndUpdate', syncLiveForOnUpdate);

subscriptionSchema.index({ schoolId: 1, createdAt: -1 });
/** The expiry sweep. */
subscriptionSchema.index({ status: 1, endsOn: 1 });

/* ------------------------------------------------------------------------- */

subscriptionSchema.virtual('isLive').get(function isLive() {
  return (
    this.status === SUBSCRIPTION_STATUS.ACTIVE || this.status === SUBSCRIPTION_STATUS.TRIAL
  );
});

/** Past its end date, including whatever grace it was given. */
subscriptionSchema.virtual('isLapsed').get(function isLapsed() {
  if (!this.endsOn) return false;
  const graceMs = (this.graceDays ?? 0) * 86_400_000;
  return Date.now() > this.endsOn.getTime() + graceMs;
});

subscriptionSchema.virtual('daysRemaining').get(function daysRemaining() {
  if (!this.endsOn) return null;
  return Math.ceil((this.endsOn.getTime() - Date.now()) / 86_400_000);
});

export const Subscription = mongoose.model('Subscription', subscriptionSchema);
export default Subscription;
