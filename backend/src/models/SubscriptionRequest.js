/**
 * SubscriptionRequest — the school's half of the sale (`SA-24`).
 *
 * Until now a school could only be *put* on a package: the whole catalogue
 * was a thing done to a tenant by somebody holding `subscription.manage`.
 * That is the wrong shape for a product people renew. A school that wants a
 * second year has to be able to say so, out of hours, without an email, and
 * see where the answer has got to.
 *
 * **It is a question, not a contract.** Creating one changes nothing a
 * school may use: no seat moves, no feature switches on, no date is set. The
 * platform answers it with a quotation, and the thing that actually starts a
 * term is a confirmed payment — three steps away and all of them ours. That
 * separation is the whole security model of this collection, and the reason
 * `subscription.request` is safe to hand a tenant when `subscription.manage`
 * is not.
 *
 * **The offer is frozen onto it.** When the platform quotes, the package's
 * price, discount, limits and features are copied into `quoted` and nothing
 * ever reads back through `packageId` again. A school that is quoted in
 * March and pays in April pays March's price, which is what being quoted
 * means — and it is the same rule `Subscription` follows, for the same
 * reason.
 */
import mongoose from 'mongoose';
import {
  BILLING_CURRENCY,
  REQUEST_KIND,
  REQUEST_STATUS,
  OPEN_REQUEST_STATUSES,
  SUBSCRIPTION_TERM,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/**
 * The offer, as it was offered.
 *
 * Everything needed to raise the invoice and then start the term, so that
 * neither step has to ask the catalogue what it currently says.
 */
const quotedSchema = new Schema(
  {
    packageName: { type: String, required: true, maxlength: 80 },
    packageCode: { type: String, required: true, maxlength: 40 },
    term: { type: String, enum: Object.values(SUBSCRIPTION_TERM), required: true },
    years: { type: Number, required: true, min: 1, max: 10 },

    currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },
    pricePerYearPaise: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    grossPaise: { type: Number, required: true, min: 0 },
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

    quotedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const subscriptionRequestSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.SUBSCRIPTION_REQUEST),
    },

    /**
     * `REQ-2026-0007`.
     *
     * The reference a school quotes back at us, and the one the platform
     * reads out on the phone. Sequential and year-scoped through the same
     * atomic counter invoices use, for the same reason: a random string is
     * useless to say out loud.
     */
    number: { type: String, required: true, maxlength: 32 },

    kind: { type: String, enum: Object.values(REQUEST_KIND), required: true, index: true },

    status: {
      type: String,
      enum: Object.values(REQUEST_STATUS),
      default: REQUEST_STATUS.SUBMITTED,
      required: true,
      index: true,
    },

    /* What they asked for ---------------------------------------------------- */

    /**
     * The package at the moment of asking. Reporting and the quotation step
     * read it; nothing that decides money reads it after `quoted` is set.
     */
    packageId: { type: Schema.Types.ObjectId, ref: 'Package', required: true, index: true },
    term: { type: String, enum: Object.values(SUBSCRIPTION_TERM), required: true },

    /**
     * When the school would like it to start.
     *
     * A preference, not a promise. The term actually starts when the money
     * is confirmed, or the day after the current one ends if that is later —
     * a school renewing in March for an April expiry does not forfeit March.
     */
    preferredStartOn: Date,

    /** What the school typed. Shown to the operator who quotes it. */
    notes: { type: String, maxlength: 2000 },

    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    /* What we offered -------------------------------------------------------- */

    quoted: { type: quotedSchema, default: null },

    quotationId: { type: Schema.Types.ObjectId, ref: 'Quotation', default: null },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
    /** Set once the term is actually running. */
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null },

    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: Date,
    rejectedReason: { type: String, maxlength: 500 },
    withdrawnAt: Date,

    activatedAt: Date,

    /**
     * `schoolId` while this request is still going somewhere, absent once it
     * is finished. See the index below — this field exists only to carry it.
     */
    openFor: { type: Schema.Types.ObjectId, default: undefined },
  },
  { timestamps: true, collection: 'subscriptionRequests' },
);

/* Indexes ------------------------------------------------------------------ */

/**
 * One open request per school, enforced by the database.
 *
 * Not `{ schoolId, status }` with a partial filter, which is the obvious
 * spelling and the wrong one: that constrains the *pair*, so a school could
 * hold one SUBMITTED and one QUOTED and one INVOICED at the same time and
 * the index would be satisfied by all three. A single field that is either
 * the school or absent is the only shape that says "one", and `sparse` is
 * what lets every finished request drop out of it.
 *
 * Without this, a school could submit forty requests in a second — a queue
 * flood with a purchase order attached — and, worse, two half-finished sales
 * could both activate and race over one term.
 */
subscriptionRequestSchema.index(
  { openFor: 1 },
  { unique: true, sparse: true, name: 'one_open_request_per_school' },
);

/**
 * Keeps `openFor` honest, whatever route changed the status.
 *
 * On the document rather than in the service, because the invariant belongs
 * to the collection: a later caller that moves a status without knowing
 * about the index still cannot leave two requests open. Assigning
 * `undefined` is how Mongoose spells `$unset`, which is what drops a
 * finished request out of a sparse index.
 */
subscriptionRequestSchema.pre('save', function syncOpenFor() {
  this.openFor = OPEN_REQUEST_STATUSES.includes(this.status) ? this.schoolId : undefined;
});

/** And for an update that never loads the document. */
function syncOpenForOnUpdate(next) {
  const update = this.getUpdate() ?? {};
  const status = update.$set?.status ?? update.status;
  if (status === undefined) return next();

  if (OPEN_REQUEST_STATUSES.includes(status)) {
    const schoolId = this.getFilter()?.schoolId ?? update.$set?.schoolId;
    if (schoolId) this.set('openFor', schoolId);
    return next();
  }

  // `$unset` written explicitly — see the note on `Subscription.liveFor`.
  this.setUpdate({ ...update, $unset: { ...(update.$unset ?? {}), openFor: '' } });
  return next();
}

subscriptionRequestSchema.pre('updateOne', syncOpenForOnUpdate);
subscriptionRequestSchema.pre('updateMany', syncOpenForOnUpdate);
subscriptionRequestSchema.pre('findOneAndUpdate', syncOpenForOnUpdate);

subscriptionRequestSchema.index({ number: 1 }, { unique: true });
subscriptionRequestSchema.index({ schoolId: 1, createdAt: -1 });
subscriptionRequestSchema.index({ status: 1, createdAt: -1 });

subscriptionRequestSchema.virtual('isOpen').get(function isOpen() {
  return OPEN_REQUEST_STATUSES.includes(this.status);
});

export const SubscriptionRequest = mongoose.model(
  'SubscriptionRequest',
  subscriptionRequestSchema,
);

export default SubscriptionRequest;
