/**
 * Payment (`SA-25`).
 *
 * The collection `docs/DATABASE.md` named and nothing built. Until now an
 * invoice carried `amountPaidPaise` and a reference string, which answers
 * "how much" and not one of the questions an accounts department actually
 * asks: who said so, when, against which transfer, and who checked.
 *
 * **Declared is not received.** A school typing a UTR into a form has told
 * us something. It has not paid us. `DECLARED` is a claim and `CONFIRMED` is
 * a fact, they are different statuses, and only `payment.confirm` — which no
 * tenant role holds — moves one to the other. Everything downstream hangs
 * off that line: an invoice settles on confirmation, and a term starts on a
 * settled invoice. Collapse the two and a school gives itself a year of
 * service by typing a number into a text box.
 *
 * **It is the only thing that moves money on an invoice.** A platform
 * operator recording a transfer they have already seen does not edit the
 * invoice either; they write a payment that is born confirmed. One ledger,
 * one path, one place to read the history from.
 */
import mongoose from 'mongoose';
import {
  BILLING_CURRENCY,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const paymentSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.PAYMENT),
    },

    /** `PAY-2026-0007`. Quoted in the reply to a school that chases one. */
    number: { type: String, required: true, maxlength: 32 },

    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },

    status: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.DECLARED,
      required: true,
      index: true,
    },

    currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },

    /**
     * What the school says it sent, in paise.
     *
     * Never trusted as what arrived — `confirmedAmountPaise` is that, and a
     * confirming operator may enter a different figure, because banks take
     * charges and people transpose digits.
     */
    amountPaise: { type: Number, required: true, min: 1 },

    method: { type: String, enum: Object.values(PAYMENT_METHOD), required: true },

    /**
     * The bank's reference — a UTR, a cheque number, a transaction id.
     *
     * Required, because a declaration with nothing to check against is not a
     * declaration. Unique per invoice, which is what makes a double submit
     * from a slow form idempotent rather than a second payment.
     */
    reference: { type: String, required: true, trim: true, maxlength: 120 },

    /** The date the school says the money left them. */
    paidOn: { type: Date, required: true },

    notes: { type: String, maxlength: 1000 },

    declaredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    declaredAt: { type: Date, default: Date.now },

    /* The platform's half ---------------------------------------------------- */

    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedAt: Date,
    /** What actually landed. Defaults to the declared figure on confirmation. */
    confirmedAmountPaise: { type: Number, default: null, min: 0 },

    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    rejectedAt: Date,
    rejectedReason: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: 'payments' },
);

/* Indexes ------------------------------------------------------------------ */

/**
 * One payment per reference per invoice.
 *
 * A school that double-taps Submit, or whose connection drops after the
 * write and retries, must not create a second claim against the same
 * transfer — the operator would confirm both and the school would be
 * credited twice. The reference is the natural idempotency key here, and
 * `CLAUDE.md` requires retry safety on submitted events.
 *
 * Rejected claims are excluded, so a genuine second attempt after a typo was
 * rejected is allowed to reuse the corrected reference.
 */
paymentSchema.index(
  { invoiceId: 1, reference: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: [PAYMENT_STATUS.DECLARED, PAYMENT_STATUS.CONFIRMED] },
    },
    name: 'one_claim_per_transfer',
  },
);

paymentSchema.index({ number: 1 }, { unique: true });
paymentSchema.index({ schoolId: 1, createdAt: -1 });
/** The platform's Payments queue: oldest unconfirmed first. */
paymentSchema.index({ status: 1, declaredAt: 1 });

/* Retention ---------------------------------------------------------------- */

/**
 * A payment is never deleted.
 *
 * "They never told us" and "they told us and we rejected it" are different
 * facts, and the second one is the one that gets argued about. A mistaken
 * claim is rejected with a reason, which leaves both halves readable.
 */
function refuseDelete(next) {
  return next(new Error('Payments are rejected, not deleted.'));
}

paymentSchema.pre('deleteMany', refuseDelete);
paymentSchema.pre('findOneAndDelete', refuseDelete);
paymentSchema.pre('deleteOne', { query: true, document: false }, refuseDelete);
paymentSchema.pre('deleteOne', { document: true, query: false }, refuseDelete);

/** What this payment is worth to an invoice. Nothing, until it is confirmed. */
paymentSchema.virtual('creditedPaise').get(function credited() {
  if (this.status !== PAYMENT_STATUS.CONFIRMED) return 0;
  return this.confirmedAmountPaise ?? this.amountPaise;
});

export const Payment = mongoose.model('Payment', paymentSchema);
export default Payment;
