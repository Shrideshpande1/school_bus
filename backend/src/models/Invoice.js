/**
 * Quotation and Invoice (`SA-20`, `SA-11`).
 *
 * Two collections, one shape, because they are the same document at two
 * points in a conversation: a quotation is what the platform offers, an
 * invoice is what it is owed. A school that buys through a procurement
 * office will not pay an invoice carrying no purchase-order number, and the
 * PO number only exists once somebody has accepted a quotation — so the
 * order matters and is modelled rather than assumed.
 *
 * **Totals are stored, not computed on read.** The lines are a snapshot; so
 * is the sum of them. An invoice whose total is recalculated by whatever
 * code happens to render it is an invoice that can quietly change after it
 * was sent, which is the one thing an invoice must not do.
 *
 * **Neither is deletable.** An issued invoice is voided, never removed: "we
 * never sent that" and "we sent it and withdrew it" are different facts, and
 * an accounts department will eventually need the second one.
 */
import mongoose from 'mongoose';
import {
  BILLING_CURRENCY,
  INVOICE_STATUS,
  PAYMENT_METHOD,
  QUOTATION_STATUS,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/**
 * One line. Quantity is a count of years or seats, not a price multiplier
 * anybody should be editing after the fact.
 */
const lineSchema = new Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 200 },
    quantity: { type: Number, default: 1, min: 0 },
    unitPricePaise: { type: Number, required: true, min: 0 },
    /** quantity × unit, less any line discount. Stored, not derived. */
    amountPaise: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

/** Everything both documents carry. */
const billingDocumentFields = (prefix) => ({
  schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

  publicId: {
    type: String,
    unique: true,
    immutable: true,
    default: () => publicId(prefix),
  },

  /**
   * The human number: `INV-2026-0007`.
   *
   * Separate from `publicId` because an accounts department needs a
   * sequential, year-scoped reference they can quote on a bank transfer, and
   * a random one is useless for that.
   */
  number: { type: String, required: true, maxlength: 32 },

  subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null, index: true },

  /** Who it is addressed to, frozen. A school may be renamed. */
  billTo: {
    name: { type: String, required: true, maxlength: 200 },
    address: { type: String, maxlength: 500 },
    email: { type: String, maxlength: 160 },
    taxId: { type: String, maxlength: 40 },
  },

  currency: { type: String, default: BILLING_CURRENCY, maxlength: 3 },

  lines: { type: [lineSchema], default: [] },

  subtotalPaise: { type: Number, required: true, min: 0 },
  discountPaise: { type: Number, default: 0, min: 0 },
  taxRatePercent: { type: Number, default: 0, min: 0, max: 100 },
  taxPaise: { type: Number, default: 0, min: 0 },
  totalPaise: { type: Number, required: true, min: 0 },

  notes: { type: String, maxlength: 2000 },

  issuedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  issuedAt: Date,
});

/* -------------------------------------------------------------------------- */
/* Quotation                                                                  */
/* -------------------------------------------------------------------------- */

const quotationSchema = new Schema(
  {
    ...billingDocumentFields(PREFIX.QUOTATION),

    status: {
      type: String,
      enum: Object.values(QUOTATION_STATUS),
      default: QUOTATION_STATUS.DRAFT,
      required: true,
      index: true,
    },

    /** A quotation is an offer, and an offer that never lapses is a price list. */
    validUntil: { type: Date, index: true },

    acceptedAt: Date,
    /**
     * What the school's procurement office gave back (`SA-20`).
     *
     * Captured on acceptance rather than on issue, because it does not exist
     * before then — and it is carried onto the invoice, which is the whole
     * reason this document comes first.
     */
    purchaseOrderNumber: { type: String, trim: true, maxlength: 60 },
    purchaseOrderDate: Date,

    declinedAt: Date,
    declinedReason: { type: String, maxlength: 500 },

    /** Set when the quotation becomes an invoice, so it cannot become two. */
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
  },
  { timestamps: true, collection: 'quotations' },
);

quotationSchema.index({ schoolId: 1, createdAt: -1 });
quotationSchema.index({ number: 1 }, { unique: true });

/* -------------------------------------------------------------------------- */
/* Invoice                                                                    */
/* -------------------------------------------------------------------------- */

const invoiceSchema = new Schema(
  {
    ...billingDocumentFields(PREFIX.INVOICE),

    status: {
      type: String,
      enum: Object.values(INVOICE_STATUS),
      default: INVOICE_STATUS.DRAFT,
      required: true,
      index: true,
    },

    quotationId: { type: Schema.Types.ObjectId, ref: 'Quotation', default: null },

    /** Carried from the accepted quotation. Shown on the document. */
    purchaseOrderNumber: { type: String, trim: true, maxlength: 60 },

    dueOn: { type: Date, index: true },

    paidAt: Date,
    paidBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    paymentMethod: { type: String, enum: Object.values(PAYMENT_METHOD), default: null },
    paymentReference: { type: String, maxlength: 120 },
    /** Partial payments are recorded; the status only moves on the full amount. */
    amountPaidPaise: { type: Number, default: 0, min: 0 },

    voidedAt: Date,
    voidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    voidedReason: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: 'invoices' },
);

invoiceSchema.index({ schoolId: 1, createdAt: -1 });
invoiceSchema.index({ number: 1 }, { unique: true });
/** The overdue sweep. */
invoiceSchema.index({ status: 1, dueOn: 1 });

invoiceSchema.virtual('outstandingPaise').get(function outstanding() {
  if (this.status === INVOICE_STATUS.VOID) return 0;
  return Math.max(0, this.totalPaise - (this.amountPaidPaise ?? 0));
});

/* Retention ---------------------------------------------------------------- */

/**
 * An issued invoice is voided, never deleted.
 *
 * A draft that was never sent may be removed — it is a working note. Once it
 * has been issued it is part of a financial record, and "we never sent that"
 * is a different claim from "we sent it and withdrew it".
 */
function refuseIfIssued(next) {
  const filter = this.getFilter?.() ?? {};
  if (filter.status === INVOICE_STATUS.DRAFT) return next();

  return next(
    new Error('Issued invoices are voided, not deleted. Filter on status: DRAFT to remove a draft.'),
  );
}

invoiceSchema.pre('deleteMany', refuseIfIssued);
invoiceSchema.pre('findOneAndDelete', refuseIfIssued);
invoiceSchema.pre('deleteOne', { query: true, document: false }, refuseIfIssued);
invoiceSchema.pre('deleteOne', { document: true, query: false }, function refuse(next) {
  if (this.status === INVOICE_STATUS.DRAFT) return next();
  return next(new Error('Issued invoices are voided, not deleted.'));
});

export const Quotation = mongoose.model('Quotation', quotationSchema);
export const Invoice = mongoose.model('Invoice', invoiceSchema);

export default Invoice;
