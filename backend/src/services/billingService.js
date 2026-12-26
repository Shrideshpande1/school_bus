/**
 * Packages, subscriptions, quotations and invoices (`SA-08`–`SA-11`,
 * `SA-18`–`SA-20`, `SC-19`).
 *
 * The shape of the thing, in one paragraph: a **package** is the shop
 * window, a **subscription** is the receipt, a **quotation** is an offer and
 * an **invoice** is a demand. The subscription copies everything it needs
 * from the package at the moment of sale, so editing the catalogue later
 * restates nobody's bill. That single decision is what most of this file
 * exists to protect.
 *
 * Money is integer paise throughout — see `utils/money.js`.
 */
import mongoose from 'mongoose';

import { Package } from '../models/Package.js';
import { Subscription } from '../models/Subscription.js';
import { Invoice, Quotation } from '../models/Invoice.js';
import { School } from '../models/School.js';
import { Counter } from '../models/Counter.js';

import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { forgetAccess } from './accessService.js';
import { notFound, conflict, validationError } from '../errors/AppError.js';
import { taxOn } from '../utils/money.js';
import {
  AUDIT_ACTION,
  EXPIRY_ACTION,
  INVOICE_STATUS,
  NOTIFICATION_EVENT,
  QUOTATION_STATUS,
  SCHOOL_STATUS,
  SUBSCRIPTION_STATUS,
} from '../constants/domain.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const up = (id) => String(id).toUpperCase();

/* -------------------------------------------------------------------------- */
/* Numbering                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * `INV-2026-0007`.
 *
 * Sequential and year-scoped, because an accounts department quotes it on a
 * bank transfer and a random string is useless for that. Through the same
 * atomic counter trips use, so two invoices raised in the same second cannot
 * take the same number.
 */
async function nextNumber(prefix) {
  const year = new Date().getUTCFullYear();
  const seq = await Counter.next(`${prefix}-${year}`);
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

/* -------------------------------------------------------------------------- */
/* The catalogue (`SA-18`)                                                    */
/* -------------------------------------------------------------------------- */

export function listPackages({ includeInactive = false } = {}) {
  const filter = includeInactive ? {} : { isActive: true };
  return Package.find(filter).sort({ sortOrder: 1, name: 1 }).lean();
}

export async function getPackage(id) {
  const pkg = await Package.findOne({ publicId: up(id) }).lean();
  if (!pkg) throw notFound('Package');
  return pkg;
}

export async function createPackage(ctx, data, { req } = {}) {
  const pkg = await Package.create(data);

  await recordAudit({
    action: AUDIT_ACTION.PACKAGE_CREATED,
    req,
    schoolId: null,
    target: { type: 'Package', id: pkg._id, publicId: pkg.publicId, label: pkg.name },
    context: { code: pkg.code, pricePerYearPaise: pkg.pricePerYearPaise },
  });

  return pkg.toObject();
}

/**
 * Edit the shop window.
 *
 * Deliberately says nothing about existing subscriptions: they carry their
 * own snapshot and are not reread from here. Raising a price tomorrow is a
 * price for tomorrow's buyers.
 */
export async function updatePackage(ctx, id, data, { req } = {}) {
  const pkg = await Package.findOne({ publicId: up(id) });
  if (!pkg) throw notFound('Package');

  Object.assign(pkg, data);
  await pkg.save();

  await recordAudit({
    action: AUDIT_ACTION.PACKAGE_UPDATED,
    req,
    schoolId: null,
    target: { type: 'Package', id: pkg._id, publicId: pkg.publicId, label: pkg.name },
    context: { changed: Object.keys(data) },
  });

  return pkg.toObject();
}

/** What a package costs on each of its terms, right now. */
export async function quotePackage(id) {
  const pkg = await Package.findOne({ publicId: up(id) });
  if (!pkg) throw notFound('Package');

  return {
    packageId: pkg.publicId,
    name: pkg.name,
    currency: pkg.currency,
    options: pkg.terms.map((t) => pkg.quote(t.term)).filter(Boolean),
  };
}

/* -------------------------------------------------------------------------- */
/* Selling (`SA-19`)                                                          */
/* -------------------------------------------------------------------------- */

/** The end of a term that starts on `startsOn` and runs `years`. */
export function endOfTerm(startsOn, years) {
  const end = new Date(startsOn);
  end.setUTCFullYear(end.getUTCFullYear() + Number(years));
  // A year's subscription starting on the 1st ends on the last day of the
  // following... month-before, not on the 1st: the school has paid for that day.
  end.setUTCDate(end.getUTCDate() - 1);
  end.setUTCHours(23, 59, 59, 999);
  return end;
}

/**
 * Put a school on a package.
 *
 * Supersedes whatever is live rather than running two, which the partial
 * unique index on the model enforces as well — a school with two live
 * subscriptions has two answers to "what may it use", and neither is
 * trustworthy.
 */
export async function subscribe(ctx, schoolId, data, { req } = {}) {
  const school = await School.findById(schoolId).select('name status').lean();
  if (!school) throw notFound('School');

  const pkg = await Package.findOne({ publicId: up(data.packageId) });
  if (!pkg) throw notFound('Package');

  const quote = pkg.quote(data.term);
  if (!quote) {
    throw validationError(
      { term: 'Not offered on this package.' },
      `${pkg.name} is not sold on that term.`,
    );
  }

  const startsOn = data.startsOn ? new Date(data.startsOn) : new Date();
  startsOn.setUTCHours(0, 0, 0, 0);

  const isTrial = Boolean(data.trial);
  const endsOn = isTrial
    ? new Date(startsOn.getTime() + (pkg.trialDays ?? 30) * 86_400_000)
    : endOfTerm(startsOn, quote.years);

  const previous = await Subscription.findOne({
    schoolId: oid(schoolId),
    status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
  });

  /*
   * Retire the old one first. The partial unique index would refuse the
   * insert otherwise, and the failure would look like a bug rather than the
   * invariant it is.
   */
  if (previous) {
    previous.status = SUBSCRIPTION_STATUS.CANCELLED;
    previous.cancelledAt = new Date();
    previous.cancelledBy = ctx.actor?.id ?? null;
    previous.cancelledReason = 'Replaced by a new subscription.';
    await previous.save();
  }

  const renewalDueOn = new Date(endsOn.getTime() - 30 * 86_400_000);

  const subscription = await Subscription.create({
    schoolId,
    packageId: pkg._id,

    // The snapshot. Nothing below is ever reread from the package.
    packageName: pkg.name,
    packageCode: pkg.code,
    term: quote.term,
    years: quote.years,
    isTrial,
    currency: pkg.currency,
    pricePerYearPaise: quote.pricePerYearPaise,
    discountPercent: quote.discountPercent,
    grossPaise: isTrial ? 0 : quote.grossPaise,
    netPaise: isTrial ? 0 : quote.netPaise,
    setupFeePaise: isTrial ? 0 : quote.setupFeePaise,
    limits: pkg.limits,
    features: pkg.features,

    status: isTrial
      ? SUBSCRIPTION_STATUS.TRIAL
      : startsOn > new Date()
        ? SUBSCRIPTION_STATUS.PENDING
        : SUBSCRIPTION_STATUS.ACTIVE,

    startsOn,
    endsOn,
    renewalDueOn,
    expiryAction: data.expiryAction ?? EXPIRY_ACTION.GRACE,
    previousSubscriptionId: previous?._id ?? null,
    soldBy: ctx.actor?.id ?? null,
    notes: data.notes,
  });

  /*
   * The school's own `features` follow the package, so the flags that have
   * been inert since M2 now mean something. `entitlementService` reads the
   * subscription first and these second, but a school screen reading
   * `school.features` directly should not disagree with it.
   */
  await School.updateOne(
    { _id: schoolId },
    {
      $set: {
        features: pkg.features,
        status: isTrial ? SCHOOL_STATUS.TRIAL : SCHOOL_STATUS.ACTIVE,
      },
    },
  );

  // The access gate caches its answer for half a minute; this school's just
  // changed, and a sale that takes thirty seconds to be felt is a support call.
  forgetAccess(schoolId);

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_CREATED,
    req,
    schoolId,
    target: {
      type: 'Subscription',
      id: subscription._id,
      publicId: subscription.publicId,
      label: `${school.name} · ${pkg.name}`,
    },
    context: {
      term: quote.term,
      netPaise: subscription.netPaise,
      trial: isTrial,
      replaced: previous?.publicId ?? null,
    },
  });

  return subscription.toObject();
}

/** This school's live subscription, with its history behind it. */
export async function subscriptionFor(schoolId) {
  const [current, history] = await Promise.all([
    Subscription.findOne({
      schoolId: oid(schoolId),
      status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
    }).lean(),
    Subscription.find({ schoolId: oid(schoolId) }).sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  return { current, history };
}

export function listSubscriptions({ status, expiringWithinDays, limit = 100 } = {}) {
  const filter = {};
  if (status) filter.status = status;

  if (expiringWithinDays) {
    filter.status = { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] };
    filter.endsOn = { $lte: new Date(Date.now() + Number(expiringWithinDays) * 86_400_000) };
  }

  return Subscription.find(filter)
    .populate('schoolId', 'name publicId status')
    .sort({ endsOn: 1 })
    .limit(Math.min(limit, 500))
    .lean();
}

export async function cancelSubscription(ctx, id, reason, { req } = {}) {
  const subscription = await Subscription.findOne({ publicId: up(id) });
  if (!subscription) throw notFound('Subscription');

  if (subscription.status === SUBSCRIPTION_STATUS.CANCELLED) {
    throw conflict('That subscription is already cancelled.');
  }

  subscription.status = SUBSCRIPTION_STATUS.CANCELLED;
  subscription.cancelledAt = new Date();
  subscription.cancelledBy = ctx.actor?.id ?? null;
  subscription.cancelledReason = reason;
  await subscription.save();
  forgetAccess(subscription.schoolId);

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_CHANGED,
    req,
    schoolId: subscription.schoolId,
    target: {
      type: 'Subscription',
      id: subscription._id,
      publicId: subscription.publicId,
      label: subscription.packageName,
    },
    context: { to: SUBSCRIPTION_STATUS.CANCELLED, reason },
  });

  return subscription.toObject();
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                  */
/* -------------------------------------------------------------------------- */

/** Build the lines and the totals for a subscription's term. */
function linesForSubscription(subscription, { taxRatePercent = 0 } = {}) {
  const lines = [
    {
      description: `${subscription.packageName} — ${subscription.years} year${subscription.years === 1 ? '' : 's'}`,
      quantity: subscription.years,
      unitPricePaise: subscription.pricePerYearPaise,
      amountPaise: subscription.grossPaise,
    },
  ];

  if (subscription.setupFeePaise > 0) {
    lines.push({
      description: 'One-off setup',
      quantity: 1,
      unitPricePaise: subscription.setupFeePaise,
      amountPaise: subscription.setupFeePaise,
    });
  }

  const subtotal = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  // The discount is on the subscription, not on the setup fee.
  const discount = subscription.grossPaise - subscription.netPaise;
  const net = subtotal - discount;
  const tax = taxOn(net, taxRatePercent);

  return {
    lines,
    subtotalPaise: subtotal,
    discountPaise: discount,
    taxRatePercent,
    taxPaise: tax,
    totalPaise: net + tax,
  };
}

/**
 * Who the document is addressed to, frozen at the moment it is raised.
 *
 * A school may be renamed or move; an invoice sent in March was addressed to
 * the name and address of March, and an accounts department matching it
 * against their own records needs it to stay that way.
 */
const billToFor = (school) => ({
  name: school.name,
  address: [
    school.address?.line1,
    school.address?.line2,
    school.address?.city,
    school.address?.state,
    school.address?.postalCode,
  ]
    .filter(Boolean)
    .join(', ') || undefined,
  email: school.primaryContact?.email,
});

/** Offer a price (`SA-20`). */
export async function createQuotation(ctx, schoolId, data, { req } = {}) {
  const school = await School.findById(schoolId).lean();
  if (!school) throw notFound('School');

  const subscription = data.subscriptionId
    ? await Subscription.findOne({ publicId: up(data.subscriptionId) }).lean()
    : null;

  if (data.subscriptionId && !subscription) throw notFound('Subscription');

  const totals = subscription
    ? linesForSubscription(subscription, { taxRatePercent: data.taxRatePercent })
    : {
        lines: data.lines ?? [],
        subtotalPaise: (data.lines ?? []).reduce((s, l) => s + l.amountPaise, 0),
        discountPaise: 0,
        taxRatePercent: data.taxRatePercent ?? 0,
        taxPaise: 0,
        totalPaise: (data.lines ?? []).reduce((s, l) => s + l.amountPaise, 0),
      };

  const quotation = await Quotation.create({
    schoolId,
    number: await nextNumber('QTN'),
    subscriptionId: subscription?._id ?? null,
    billTo: billToFor(school),
    ...totals,
    status: QUOTATION_STATUS.SENT,
    validUntil: data.validUntil ?? new Date(Date.now() + 30 * 86_400_000),
    notes: data.notes,
    issuedBy: ctx.actor?.id ?? null,
    issuedAt: new Date(),
  });

  await recordAudit({
    action: AUDIT_ACTION.QUOTATION_ISSUED,
    req,
    schoolId,
    target: {
      type: 'Quotation',
      id: quotation._id,
      publicId: quotation.publicId,
      label: quotation.number,
    },
    context: { totalPaise: quotation.totalPaise },
  });

  return quotation.toObject();
}

/**
 * The school accepted, and gave a purchase-order number.
 *
 * The PO is captured here rather than at issue because it does not exist
 * before now — a procurement office raises it *in response to* a quotation.
 * This is the whole reason the quotation comes first.
 */
export async function acceptQuotation(ctx, id, { purchaseOrderNumber, purchaseOrderDate }, { req } = {}) {
  const quotation = await Quotation.findOne({ publicId: up(id) });
  if (!quotation) throw notFound('Quotation');

  if (quotation.status === QUOTATION_STATUS.ACCEPTED) {
    throw conflict('That quotation has already been accepted.');
  }

  quotation.status = QUOTATION_STATUS.ACCEPTED;
  quotation.acceptedAt = new Date();
  quotation.purchaseOrderNumber = purchaseOrderNumber;
  quotation.purchaseOrderDate = purchaseOrderDate;
  await quotation.save();

  await recordAudit({
    action: AUDIT_ACTION.QUOTATION_ISSUED,
    req,
    schoolId: quotation.schoolId,
    target: {
      type: 'Quotation',
      id: quotation._id,
      publicId: quotation.publicId,
      label: quotation.number,
    },
    // The PO number is the point of this step, so it is what the row records.
    context: { accepted: true, purchaseOrderNumber },
  });

  return quotation.toObject();
}

/**
 * Raise an invoice.
 *
 * From an accepted quotation where there is one, carrying its PO number
 * forward — a school that buys through procurement will not pay without it.
 * A quotation can become exactly one invoice.
 */
export async function createInvoice(ctx, schoolId, data, { req } = {}) {
  const school = await School.findById(schoolId).lean();
  if (!school) throw notFound('School');

  let quotation = null;
  if (data.quotationId) {
    quotation = await Quotation.findOne({ publicId: up(data.quotationId) });
    if (!quotation) throw notFound('Quotation');
    if (quotation.invoiceId) {
      throw conflict('That quotation has already been invoiced.', undefined, {
        invoiceId: String(quotation.invoiceId),
      });
    }
  }

  const subscription = data.subscriptionId
    ? await Subscription.findOne({ publicId: up(data.subscriptionId) }).lean()
    : quotation?.subscriptionId
      ? await Subscription.findById(quotation.subscriptionId).lean()
      : null;

  const totals = quotation
    ? {
        lines: quotation.lines,
        subtotalPaise: quotation.subtotalPaise,
        discountPaise: quotation.discountPaise,
        taxRatePercent: quotation.taxRatePercent,
        taxPaise: quotation.taxPaise,
        totalPaise: quotation.totalPaise,
      }
    : subscription
      ? linesForSubscription(subscription, { taxRatePercent: data.taxRatePercent })
      : null;

  if (!totals) {
    throw validationError(
      { subscriptionId: 'Required.' },
      'An invoice needs a subscription or an accepted quotation behind it.',
    );
  }

  const invoice = await Invoice.create({
    schoolId,
    number: await nextNumber('INV'),
    subscriptionId: subscription?._id ?? null,
    quotationId: quotation?._id ?? null,
    purchaseOrderNumber: quotation?.purchaseOrderNumber ?? data.purchaseOrderNumber,
    billTo: billToFor(school),
    ...totals,
    status: INVOICE_STATUS.ISSUED,
    dueOn: data.dueOn ?? new Date(Date.now() + 30 * 86_400_000),
    notes: data.notes,
    issuedBy: ctx.actor?.id ?? null,
    issuedAt: new Date(),
  });

  if (quotation) {
    quotation.invoiceId = invoice._id;
    await quotation.save();
  }

  await recordAudit({
    action: AUDIT_ACTION.INVOICE_ISSUED,
    req,
    schoolId,
    target: { type: 'Invoice', id: invoice._id, publicId: invoice.publicId, label: invoice.number },
    context: { totalPaise: invoice.totalPaise, purchaseOrderNumber: invoice.purchaseOrderNumber },
  });

  notify({
    event: NOTIFICATION_EVENT.INVOICE_ISSUED,
    schoolId: String(schoolId),
    notifyStaff: true,
    title: `Invoice ${invoice.number}`,
    body: 'An invoice has been issued to your school.',
    invoiceId: invoice.publicId,
  });

  return invoice.toObject();
}

export function listInvoices({ schoolId, status, limit = 100 } = {}) {
  const filter = {};
  if (schoolId) filter.schoolId = oid(schoolId);
  if (status) filter.status = status;

  return Invoice.find(filter)
    .populate('schoolId', 'name publicId')
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 500))
    .lean();
}

export function listQuotations({ schoolId, status, limit = 100 } = {}) {
  const filter = {};
  if (schoolId) filter.schoolId = oid(schoolId);
  if (status) filter.status = status;

  return Quotation.find(filter)
    .populate('schoolId', 'name publicId')
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 500))
    .lean();
}

/*
 * Marking an invoice paid used to live here and mutated `amountPaidPaise`
 * directly. It moved to `saleService.recordConfirmedPayment`, because there
 * is now a `payments` collection and an invoice that can be settled by two
 * different code paths is an invoice with two different histories. One
 * ledger: every paisa credited to an invoice is a confirmed `Payment` row,
 * whether a school declared it or an operator recorded a transfer they had
 * already seen on a statement.
 */

/** Withdraw it. Never deletion — see the note on the model. */
export async function voidInvoice(ctx, id, reason, { req } = {}) {
  const invoice = await Invoice.findOne({ publicId: up(id) });
  if (!invoice) throw notFound('Invoice');

  if (invoice.status === INVOICE_STATUS.PAID) {
    throw conflict('A paid invoice cannot be voided. Raise a credit note instead.');
  }

  invoice.status = INVOICE_STATUS.VOID;
  invoice.voidedAt = new Date();
  invoice.voidedBy = ctx.actor?.id ?? null;
  invoice.voidedReason = reason;
  await invoice.save();

  await recordAudit({
    action: AUDIT_ACTION.INVOICE_VOIDED,
    req,
    schoolId: invoice.schoolId,
    target: { type: 'Invoice', id: invoice._id, publicId: invoice.publicId, label: invoice.number },
    context: { reason },
  });

  return invoice.toObject();
}

export default {
  listPackages,
  getPackage,
  createPackage,
  updatePackage,
  quotePackage,
  subscribe,
  subscriptionFor,
  listSubscriptions,
  cancelSubscription,
  createQuotation,
  acceptQuotation,
  createInvoice,
  listInvoices,
  listQuotations,
  voidInvoice,
  endOfTerm,
};
