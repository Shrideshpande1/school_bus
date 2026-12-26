/**
 * The sale, from the school's side (`SA-24`–`SA-26`).
 *
 * M11 built the shop and the ledger. What it did not build was the
 * conversation between them: a school could be *put* on a package by
 * somebody holding `subscription.manage`, and that was the only way onto
 * one. This file is the other half — the school asks, we quote, they accept,
 * we invoice, they pay, we confirm, and the term starts.
 *
 * Seven steps, and the line that matters runs between the fifth and the
 * sixth.
 *
 * ```
 *   school                            platform
 *   ------                            --------
 *   1  request a package      ->
 *                             <-      2  quote it, freezing the price
 *   3  accept, with a PO      ->
 *                             <-      4  raise the invoice
 *   5  declare the transfer   ->
 *                             <-      6  confirm the money arrived
 *                             <-      7  the term starts
 * ```
 *
 * **Steps 1, 3 and 5 are the only ones a tenant can take, and none of them
 * changes what the school may use.** A request is a question. An acceptance
 * is a promise to pay. A declaration is a claim about a bank transfer. The
 * three things that actually move — the price, the invoice and the term —
 * are all ours. That is why `subscription.request` and `payment.declare` are
 * safe to hand a school administrator while `subscription.manage` and
 * `payment.confirm` are not, and it is the property the security tests are
 * written against.
 *
 * ## Two things are frozen, and for the same reason
 *
 * `SubscriptionRequest.quoted` freezes the package at the moment we quote;
 * `Subscription` freezes it again at the moment the term starts. A school
 * quoted in March and paying in April pays March's price, because that is
 * what being quoted means — and no read anywhere between those two points
 * goes back to the catalogue to ask what it says now.
 *
 * ## Dates
 *
 * A term starts when the money is confirmed, not when it was asked for. The
 * one exception is a renewal that arrives early: if the current term still
 * has time on it, the new one starts the day after it ends, so a school that
 * renews in March for an April expiry does not forfeit March. Nobody should
 * be punished for paying on time.
 */
import mongoose from 'mongoose';

import { Package } from '../models/Package.js';
import { Subscription } from '../models/Subscription.js';
import { SubscriptionRequest } from '../models/SubscriptionRequest.js';
import { Payment } from '../models/Payment.js';
import { Invoice, Quotation } from '../models/Invoice.js';
import { School } from '../models/School.js';
import { Counter } from '../models/Counter.js';
import { PlatformSettings } from '../models/PlatformSettings.js';

import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { forgetAccess } from './accessService.js';
import { endOfTerm } from './billingService.js';
import { notFound, conflict, validationError, forbidden } from '../errors/AppError.js';
import { taxOn } from '../utils/money.js';
import { logger } from '../config/logger.js';
import {
  AUDIT_ACTION,
  EXPIRY_ACTION,
  INVOICE_STATUS,
  NOTIFICATION_EVENT,
  NOTIFICATION_PRIORITY,
  OPEN_REQUEST_STATUSES,
  PAYMENT_STATUS,
  QUOTATION_STATUS,
  REQUEST_KIND,
  REQUEST_STATUS,
  SCHOOL_STATUS,
  SUBSCRIPTION_STATUS,
} from '../constants/domain.js';

const log = logger.child({ module: 'saleService' });

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const up = (id) => String(id).toUpperCase();
const DAY_MS = 86_400_000;

/** Mongo's duplicate-key error, whatever threw it. */
const isDuplicate = (err) => err?.code === 11000;

/**
 * `REQ-2026-0007`.
 *
 * The same atomic counter invoices use, so two requests raised in the same
 * second cannot take one number.
 */
async function nextNumber(prefix) {
  const year = new Date().getUTCFullYear();
  const seq = await Counter.next(`${prefix}-${year}`);
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

/* -------------------------------------------------------------------------- */
/* The shop window, as a school sees it                                       */
/* -------------------------------------------------------------------------- */

/**
 * What this school may ask for.
 *
 * Active and public only — a negotiated rate for one school is sellable by
 * the platform and must not appear in everybody's list of things to ask for.
 * Each package arrives already priced on every term it is offered on, by the
 * server, because a figure a buyer is shown and a figure they are charged
 * that were computed in different places will eventually differ.
 *
 * The trial is marked rather than hidden, and carries whether this school
 * may still take one, so the screen can say "already used" instead of
 * offering a button that will be refused.
 */
export async function catalogueFor(schoolId) {
  const [packages, everTrialled, live] = await Promise.all([
    Package.find({ isActive: true, isPublic: true }).sort({ sortOrder: 1, name: 1 }),
    hasEverTrialled(schoolId),
    liveSubscription(schoolId),
  ]);

  return {
    trialAvailable: !everTrialled && !live,
    currentPackageCode: live?.packageCode ?? null,
    packages: packages.map((pkg) => ({
      publicId: pkg.publicId,
      name: pkg.name,
      code: pkg.code,
      description: pkg.description,
      currency: pkg.currency,
      pricePerYearPaise: pkg.pricePerYearPaise,
      setupFeePaise: pkg.setupFeePaise,
      limits: pkg.limits,
      features: pkg.features,
      isTrial: pkg.isTrial === true,
      trialDays: pkg.trialDays,
      sortOrder: pkg.sortOrder,
      options: pkg.terms.map((t) => pkg.quote(t.term)).filter(Boolean),
    })),
  };
}

const liveSubscription = (schoolId) =>
  Subscription.findOne({
    schoolId: oid(schoolId),
    status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
  }).lean();

/**
 * Has this school ever had a trial?
 *
 * Asked of the whole history, not of what is live, because the abuse this
 * stops is taking a free week, letting it lapse, and taking another. The
 * flag is on the subscription for exactly this query — a finished trial and
 * a finished paid year both read `EXPIRED`, so the status cannot answer it.
 */
const hasEverTrialled = (schoolId) =>
  Subscription.exists({ schoolId: oid(schoolId), isTrial: true });

/* -------------------------------------------------------------------------- */
/* 1 — the school asks                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Work out what kind of request this is. **Never ask the client.**
 *
 * The kind decides whether money is involved and whether a term chains onto
 * an existing one, so it is derived from the records every time. A client
 * that could name it could name `TRIAL` for a paid package and let itself in
 * free, which is the first thing worth trying against this endpoint and is
 * therefore the first thing the security suite tries.
 */
function kindFor(pkg, live) {
  if (pkg.isTrial) return REQUEST_KIND.TRIAL;
  if (!live) return REQUEST_KIND.NEW;
  return live.packageCode === pkg.code ? REQUEST_KIND.RENEWAL : REQUEST_KIND.CHANGE;
}

/**
 * Ask to be put on a package.
 *
 * A trial activates itself, because there is no money to confirm and making
 * a school wait a working day to try the product is how a trial stops being
 * one. Everything else becomes a question for the platform.
 */
export async function createRequest(ctx, schoolId, data, { req } = {}) {
  const school = await School.findById(schoolId).select('name status').lean();
  if (!school) throw notFound('School');

  if (school.status === SCHOOL_STATUS.CANCELLED) {
    throw forbidden('This school is closed. Reopening it is a platform action.');
  }

  const pkg = await Package.findOne({ publicId: up(data.packageId) });
  if (!pkg) throw notFound('Package');

  /*
   * Withdrawn or private packages are not in the catalogue a school was
   * shown, so asking for one by id is either a stale screen or somebody
   * trying ids. Both get the same answer, and neither gets a different one
   * depending on which it was.
   */
  if (!pkg.isActive || !pkg.isPublic) throw notFound('Package');

  const live = await liveSubscription(schoolId);
  const kind = kindFor(pkg, live);

  /* A trial, which is its own path entirely ------------------------------- */

  if (kind === REQUEST_KIND.TRIAL) {
    if (live) {
      throw conflict(
        `${school.name} is already on ${live.packageName}. A trial is for schools that are not on a package.`,
      );
    }

    if (await hasEverTrialled(schoolId)) {
      throw conflict(
        'This school has already had its trial. Choose a package to continue.',
        undefined,
        { reason: 'TRIAL_ALREADY_USED' },
      );
    }

    return startTrial(ctx, { school, schoolId, pkg, data, req });
  }

  /* Everything else is a question ----------------------------------------- */

  const term = pkg.terms.find((t) => t.term === data.term);
  if (!term) {
    throw validationError(
      { term: 'Not offered on this package.' },
      `${pkg.name} is not sold on that term.`,
    );
  }

  let request;
  try {
    request = await SubscriptionRequest.create({
      schoolId,
      number: await nextNumber('REQ'),
      kind,
      status: REQUEST_STATUS.SUBMITTED,
      packageId: pkg._id,
      term: data.term,
      preferredStartOn: data.preferredStartOn,
      notes: data.notes,
      requestedBy: ctx.actor?.id ?? null,
    });
  } catch (err) {
    if (isDuplicate(err)) {
      throw conflict(
        'There is already an open request for this school. Withdraw it before raising another.',
        undefined,
        { reason: 'REQUEST_ALREADY_OPEN' },
      );
    }
    throw err;
  }

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_REQUESTED,
    req,
    schoolId,
    target: {
      type: 'SubscriptionRequest',
      id: request._id,
      publicId: request.publicId,
      label: request.number,
    },
    context: { kind, packageCode: pkg.code, term: data.term },
  });

  return request.toObject();
}

/**
 * Start a trial, now.
 *
 * The only place in this file where a tenant's own action starts a term, and
 * it is safe because the term is free, it is a week long, and it can only
 * ever happen once per school — which is checked above against the whole
 * history rather than against what is live.
 */
async function startTrial(ctx, { school, schoolId, pkg, data, req }) {
  const startsOn = startOfToday();
  const days = pkg.trialDays ?? 7;
  /*
   * A seven-day trial starting today ends at the end of the seventh day,
   * not the eighth. `start + 7 days` is midnight on day eight; one
   * millisecond back from it is the last instant the school is entitled to,
   * which is what `endsOn` means everywhere else in this subsystem.
   */
  const endsOn = new Date(startsOn.getTime() + days * DAY_MS - 1);

  const subscription = await Subscription.create({
    schoolId,
    packageId: pkg._id,

    packageName: pkg.name,
    packageCode: pkg.code,
    term: data.term ?? pkg.terms[0]?.term,
    years: 1,
    isTrial: true,

    currency: pkg.currency,
    // A trial is priced at nothing by construction, not by somebody
    // remembering to type a zero into the catalogue.
    pricePerYearPaise: 0,
    discountPercent: 0,
    grossPaise: 0,
    netPaise: 0,
    setupFeePaise: 0,

    limits: pkg.limits,
    features: pkg.features,

    status: SUBSCRIPTION_STATUS.TRIAL,
    startsOn,
    endsOn,
    renewalDueOn: new Date(Math.max(startsOn.getTime(), endsOn.getTime() - 2 * DAY_MS)),
    /*
     * A trial that lapses goes read-only rather than into grace. Grace on a
     * free term is just a longer free term, and the point of the week is
     * that it ends.
     */
    expiryAction: EXPIRY_ACTION.SUSPEND,
    graceDays: 0,
    soldBy: ctx.actor?.id ?? null,
    notes: data.notes,
  });

  const request = await SubscriptionRequest.create({
    schoolId,
    number: await nextNumber('REQ'),
    kind: REQUEST_KIND.TRIAL,
    status: REQUEST_STATUS.ACTIVATED,
    packageId: pkg._id,
    term: subscription.term,
    notes: data.notes,
    requestedBy: ctx.actor?.id ?? null,
    subscriptionId: subscription._id,
    activatedAt: new Date(),
  });

  await School.updateOne(
    { _id: schoolId },
    { $set: { features: pkg.features, status: SCHOOL_STATUS.TRIAL } },
  );
  forgetAccess(schoolId);

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_CREATED,
    req,
    schoolId,
    target: {
      type: 'Subscription',
      id: subscription._id,
      publicId: subscription.publicId,
      label: `${school.name} · ${pkg.name} trial`,
    },
    context: { trial: true, days, selfServe: true },
  });

  notify({
    event: NOTIFICATION_EVENT.SUBSCRIPTION_ACTIVATED,
    schoolId: String(schoolId),
    notifyStaff: true,
    title: `Your ${days}-day trial has started`,
    body: `${pkg.name} is active until ${endsOn.toISOString().slice(0, 10)}. Pick a package before then to carry on.`,
    subscriptionId: subscription.publicId,
  });

  return { ...request.toObject(), subscription: subscription.toObject() };
}

/** Midnight today, UTC. Terms are whole days. */
function startOfToday(now = new Date()) {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/* -------------------------------------------------------------------------- */
/* Reading requests                                                           */
/* -------------------------------------------------------------------------- */

export function listRequests({ schoolId, status, open, limit = 100 } = {}) {
  const filter = {};
  if (schoolId) filter.schoolId = oid(schoolId);
  if (status) filter.status = status;
  else if (open) filter.status = { $in: [...OPEN_REQUEST_STATUSES] };

  return SubscriptionRequest.find(filter)
    .populate('schoolId', 'name publicId status')
    .populate('packageId', 'name code')
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(limit) || 100, 500))
    .lean();
}

/**
 * One request, narrowed by tenant when the caller has one.
 *
 * `schoolId` is passed by the school plane and omitted by the platform
 * plane. It is applied in the **query**, not checked after the read, so a
 * school asking for another school's request by id gets the same answer as
 * one asking for an id that does not exist — which is the answer that
 * discloses nothing.
 */
export async function getRequest(id, { schoolId } = {}) {
  const filter = { publicId: up(id) };
  if (schoolId) filter.schoolId = oid(schoolId);

  const request = await SubscriptionRequest.findOne(filter);
  if (!request) throw notFound('Request');
  return request;
}

/**
 * The school changed its mind.
 *
 * Allowed up to the moment they accept, and not after. Accepting is a
 * commitment with a purchase-order number on it and an invoice behind it;
 * unpicking that is a conversation, not a button.
 *
 * It was `SUBMITTED` only, which was a dead end: one open request per school
 * is an invariant, so a school that asked for the wrong package and was
 * quoted for it could neither withdraw that request nor raise another, and
 * was stuck until somebody at the platform rejected it for them.
 */
const WITHDRAWABLE = [REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.QUOTED];

export async function withdrawRequest(ctx, id, { schoolId, req } = {}) {
  const request = await getRequest(id, { schoolId });

  if (!WITHDRAWABLE.includes(request.status)) {
    throw conflict(
      request.status === REQUEST_STATUS.ACCEPTED || request.status === REQUEST_STATUS.INVOICED
        ? 'This has been accepted and invoiced. Talk to us rather than withdrawing it.'
        : `This request is already ${request.status.toLowerCase()}.`,
    );
  }

  request.status = REQUEST_STATUS.WITHDRAWN;
  request.withdrawnAt = new Date();
  await request.save();

  await retireQuotationFor(request, 'The school withdrew the request.');

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_REQUEST_REVIEWED,
    req,
    schoolId: request.schoolId,
    target: {
      type: 'SubscriptionRequest',
      id: request._id,
      publicId: request.publicId,
      label: request.number,
    },
    context: { to: REQUEST_STATUS.WITHDRAWN, by: 'school' },
  });

  return request.toObject();
}

/**
 * Take an offer off the table when the request behind it ends.
 *
 * A quotation outlived its request: rejecting or withdrawing one left the
 * `SENT` quotation exactly where it was, so the school was still told "you
 * have a quotation waiting", still shown the form to accept it, and could
 * still accept an offer against a request that no longer existed. The
 * acceptance then went nowhere, because invoicing reads the request.
 *
 * Only `SENT` is retired. An accepted quotation is a commitment and a
 * declined one is already settled; neither should be rewritten because the
 * request moved.
 */
async function retireQuotationFor(request, reason) {
  if (!request.quotationId) return;

  await Quotation.updateOne(
    { _id: request.quotationId, status: QUOTATION_STATUS.SENT },
    {
      $set: {
        status: QUOTATION_STATUS.DECLINED,
        declinedAt: new Date(),
        declinedReason: reason ?? 'The request it was raised against ended.',
      },
    },
  );
}

/* -------------------------------------------------------------------------- */
/* 2 — the platform quotes it                                                 */
/* -------------------------------------------------------------------------- */

/** The lines and totals a quotation or an invoice carries for a frozen offer. */
function linesFor(quoted, { taxRatePercent = 0 } = {}) {
  const lines = [
    {
      description: `${quoted.packageName} — ${quoted.years} year${quoted.years === 1 ? '' : 's'}`,
      quantity: quoted.years,
      unitPricePaise: quoted.pricePerYearPaise,
      amountPaise: quoted.grossPaise,
    },
  ];

  if (quoted.setupFeePaise > 0) {
    lines.push({
      description: 'One-off setup',
      quantity: 1,
      unitPricePaise: quoted.setupFeePaise,
      amountPaise: quoted.setupFeePaise,
    });
  }

  const subtotalPaise = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  // The discount is on the term, never on the setup fee.
  const discountPaise = quoted.grossPaise - quoted.netPaise;
  const net = subtotalPaise - discountPaise;
  const taxPaise = taxOn(net, taxRatePercent);

  return {
    lines,
    subtotalPaise,
    discountPaise,
    taxRatePercent,
    taxPaise,
    totalPaise: net + taxPaise,
  };
}

const billToFor = (school) => ({
  name: school.name,
  address:
    [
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

/**
 * Answer a request with a price.
 *
 * This is the moment the offer is frozen. Everything the invoice will charge
 * and the term will grant is copied onto the request, and no later step
 * reads the catalogue again — so editing the package tomorrow cannot restate
 * a quotation sent today, which is the same promise `Subscription` makes one
 * step further on.
 */
export async function quoteRequest(ctx, id, data = {}, { req } = {}) {
  const request = await getRequest(id);

  if (request.status !== REQUEST_STATUS.SUBMITTED) {
    throw conflict(`This request is already ${request.status.toLowerCase()}.`);
  }

  const [school, pkg, settings] = await Promise.all([
    School.findById(request.schoolId).lean(),
    Package.findById(request.packageId),
    PlatformSettings.current(),
  ]);

  if (!school) throw notFound('School');
  if (!pkg) throw notFound('Package');

  const priced = pkg.quote(request.term);
  if (!priced) {
    throw conflict(
      `${pkg.name} is no longer sold on the term this request asked for. Reject it and ask them to choose again.`,
    );
  }

  const quoted = {
    packageName: pkg.name,
    packageCode: pkg.code,
    term: priced.term,
    years: priced.years,
    currency: pkg.currency,
    pricePerYearPaise: priced.pricePerYearPaise,
    discountPercent: priced.discountPercent,
    grossPaise: priced.grossPaise,
    netPaise: priced.netPaise,
    setupFeePaise: priced.setupFeePaise,
    limits: pkg.limits,
    features: pkg.features,
    quotedAt: new Date(),
  };

  const taxRatePercent = data.taxRatePercent ?? settings?.billing?.defaultTaxRatePercent ?? 0;
  const validDays = settings?.billing?.quotationValidDays ?? 30;

  const quotation = await Quotation.create({
    schoolId: request.schoolId,
    number: await nextNumber('QTN'),
    billTo: billToFor(school),
    ...linesFor(quoted, { taxRatePercent }),
    status: QUOTATION_STATUS.SENT,
    validUntil: data.validUntil ?? new Date(Date.now() + validDays * DAY_MS),
    notes: data.notes,
    issuedBy: ctx.actor?.id ?? null,
    issuedAt: new Date(),
  });

  request.quoted = quoted;
  request.quotationId = quotation._id;
  request.status = REQUEST_STATUS.QUOTED;
  request.reviewedBy = ctx.actor?.id ?? null;
  request.reviewedAt = new Date();
  await request.save();

  await recordAudit({
    action: AUDIT_ACTION.QUOTATION_ISSUED,
    req,
    schoolId: request.schoolId,
    target: {
      type: 'Quotation',
      id: quotation._id,
      publicId: quotation.publicId,
      label: quotation.number,
    },
    context: { requestNumber: request.number, totalPaise: quotation.totalPaise },
  });

  notify({
    event: NOTIFICATION_EVENT.QUOTATION_ISSUED,
    schoolId: String(request.schoolId),
    notifyStaff: true,
    title: `Quotation ${quotation.number}`,
    body: `We have quoted for ${quoted.packageName}. Accept it in Billing to be invoiced.`,
    quotationId: quotation.publicId,
  });

  return { request: request.toObject(), quotation: quotation.toObject() };
}

/** We are not selling them this. */
export async function rejectRequest(ctx, id, reason, { req } = {}) {
  const request = await getRequest(id);

  if (!OPEN_REQUEST_STATUSES.includes(request.status)) {
    throw conflict(`This request is already ${request.status.toLowerCase()}.`);
  }

  request.status = REQUEST_STATUS.REJECTED;
  request.rejectedReason = reason;
  request.reviewedBy = ctx.actor?.id ?? null;
  request.reviewedAt = new Date();
  await request.save();

  await retireQuotationFor(request, reason);

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_REQUEST_REVIEWED,
    req,
    schoolId: request.schoolId,
    target: {
      type: 'SubscriptionRequest',
      id: request._id,
      publicId: request.publicId,
      label: request.number,
    },
    context: { to: REQUEST_STATUS.REJECTED, reason },
  });

  notify({
    event: NOTIFICATION_EVENT.SUBSCRIPTION_REQUEST_REJECTED,
    schoolId: String(request.schoolId),
    notifyStaff: true,
    title: `Request ${request.number} was not accepted`,
    body: reason ?? 'Talk to your account manager.',
    requestId: request.publicId,
  });

  return request.toObject();
}

/* -------------------------------------------------------------------------- */
/* 3 — the school accepts                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Accept a quotation, with the purchase-order number it produced.
 *
 * Reachable from both planes: by the school itself, which is who actually
 * accepts an offer, and by a platform operator recording an acceptance that
 * arrived by email. `schoolId` narrows the lookup when a tenant asks, so a
 * school cannot reach another school's quotation by trying ids — and gets
 * the not-found answer rather than a forbidden one, which would confirm the
 * id exists.
 */
export async function acceptQuotation(ctx, id, data, { schoolId, req } = {}) {
  const filter = { publicId: up(id) };
  if (schoolId) filter.schoolId = oid(schoolId);

  const quotation = await Quotation.findOne(filter);
  if (!quotation) throw notFound('Quotation');

  if (quotation.status === QUOTATION_STATUS.ACCEPTED) {
    throw conflict('That quotation has already been accepted.');
  }

  if (quotation.status === QUOTATION_STATUS.DECLINED) {
    throw conflict('That quotation was declined. Ask for a new one.');
  }

  /*
   * An offer that has lapsed is not an offer. Without this a school could
   * sit on a quotation for a year and then accept last year's price, which
   * is exactly what `validUntil` exists to prevent and exactly what nothing
   * was checking.
   */
  if (quotation.validUntil && quotation.validUntil.getTime() < Date.now()) {
    throw conflict(
      `Quotation ${quotation.number} expired on ${quotation.validUntil.toISOString().slice(0, 10)}. Ask for a new one.`,
      undefined,
      { reason: 'QUOTATION_EXPIRED' },
    );
  }

  /*
   * The request behind it has to still be open.
   *
   * Without this an acceptance could land on a quotation whose request was
   * rejected or withdrawn — and go nowhere, because invoicing reads the
   * request, not the quotation. The school would have given a purchase-order
   * number against an offer that could never become an invoice.
   */
  const request = await SubscriptionRequest.findOne({ quotationId: quotation._id });

  if (request && request.status !== REQUEST_STATUS.QUOTED) {
    throw conflict(
      `Request ${request.number} is ${request.status.toLowerCase()}, so this quotation can no longer be accepted. Ask for a new one.`,
      undefined,
      { reason: 'REQUEST_NOT_OPEN' },
    );
  }

  quotation.status = QUOTATION_STATUS.ACCEPTED;
  quotation.acceptedAt = new Date();
  quotation.purchaseOrderNumber = data.purchaseOrderNumber;
  quotation.purchaseOrderDate = data.purchaseOrderDate;
  await quotation.save();

  if (request) {
    request.status = REQUEST_STATUS.ACCEPTED;
    await request.save();
  }

  await recordAudit({
    action: AUDIT_ACTION.QUOTATION_ACCEPTED,
    req,
    schoolId: quotation.schoolId,
    target: {
      type: 'Quotation',
      id: quotation._id,
      publicId: quotation.publicId,
      label: quotation.number,
    },
    context: {
      purchaseOrderNumber: data.purchaseOrderNumber,
      by: schoolId ? 'school' : 'platform',
    },
  });

  return quotation.toObject();
}

/* -------------------------------------------------------------------------- */
/* 4 — the platform invoices it                                               */
/* -------------------------------------------------------------------------- */

/**
 * Raise the invoice for an accepted quotation.
 *
 * The totals are copied from the quotation rather than recomputed, because
 * an invoice whose figures are worked out again by whatever code renders it
 * is an invoice that can quietly disagree with the offer it came from.
 */
export async function invoiceRequest(ctx, id, data = {}, { req } = {}) {
  const request = await getRequest(id);

  if (request.status !== REQUEST_STATUS.ACCEPTED) {
    throw conflict(
      request.status === REQUEST_STATUS.QUOTED
        ? 'The school has not accepted the quotation yet.'
        : `This request is ${request.status.toLowerCase()}.`,
    );
  }

  if (request.invoiceId) throw conflict('That request has already been invoiced.');

  const [school, quotation, settings] = await Promise.all([
    School.findById(request.schoolId).lean(),
    Quotation.findById(request.quotationId),
    PlatformSettings.current(),
  ]);

  if (!school) throw notFound('School');
  if (!quotation) throw notFound('Quotation');

  const dueDays = settings?.billing?.paymentTermsDays ?? 30;

  const invoice = await Invoice.create({
    schoolId: request.schoolId,
    number: await nextNumber('INV'),
    quotationId: quotation._id,
    purchaseOrderNumber: quotation.purchaseOrderNumber,
    billTo: quotation.billTo,
    lines: quotation.lines,
    subtotalPaise: quotation.subtotalPaise,
    discountPaise: quotation.discountPaise,
    taxRatePercent: quotation.taxRatePercent,
    taxPaise: quotation.taxPaise,
    totalPaise: quotation.totalPaise,
    status: INVOICE_STATUS.ISSUED,
    dueOn: data.dueOn ?? new Date(Date.now() + dueDays * DAY_MS),
    notes: data.notes,
    issuedBy: ctx.actor?.id ?? null,
    issuedAt: new Date(),
  });

  quotation.invoiceId = invoice._id;
  await quotation.save();

  request.invoiceId = invoice._id;
  request.status = REQUEST_STATUS.INVOICED;
  await request.save();

  await recordAudit({
    action: AUDIT_ACTION.INVOICE_ISSUED,
    req,
    schoolId: request.schoolId,
    target: { type: 'Invoice', id: invoice._id, publicId: invoice.publicId, label: invoice.number },
    context: {
      requestNumber: request.number,
      totalPaise: invoice.totalPaise,
      purchaseOrderNumber: invoice.purchaseOrderNumber,
    },
  });

  notify({
    event: NOTIFICATION_EVENT.INVOICE_ISSUED,
    schoolId: String(request.schoolId),
    notifyStaff: true,
    priority: NOTIFICATION_PRIORITY.HIGH,
    title: `Invoice ${invoice.number}`,
    body: 'Your invoice is ready. Record the transfer in Billing once you have paid it.',
    invoiceId: invoice.publicId,
  });

  return { request: request.toObject(), invoice: invoice.toObject() };
}

/* -------------------------------------------------------------------------- */
/* 5 — the school says it paid                                                */
/* -------------------------------------------------------------------------- */

/**
 * Record a claim that a transfer was made (`SA-25`).
 *
 * **This changes nothing.** The invoice is untouched, no term starts, and
 * the school's access is exactly what it was a moment earlier. All that
 * exists afterwards is a row saying somebody at the school says they sent us
 * money, with a reference an operator can look for on a bank statement.
 *
 * It is the step that makes the gateway's absence survivable (`SA-16`): the
 * reconciliation is manual, so the claim and the confirmation have to be
 * separate records with separate permissions.
 */
export async function declarePayment(ctx, schoolId, invoiceId, data, { req } = {}) {
  /*
   * Narrowed by tenant in the query. A school guessing another school's
   * invoice id gets "no such invoice", which is true from where they are
   * standing and discloses nothing about whether it exists.
   */
  const invoice = await Invoice.findOne({ publicId: up(invoiceId), schoolId: oid(schoolId) });
  if (!invoice) throw notFound('Invoice');

  if (invoice.status === INVOICE_STATUS.VOID) {
    throw conflict('That invoice was withdrawn. Nothing is owed on it.');
  }

  if (invoice.status === INVOICE_STATUS.PAID) {
    throw conflict('That invoice is already settled.');
  }

  const outstanding = Math.max(0, invoice.totalPaise - (invoice.amountPaidPaise ?? 0));
  const declaredElsewhere = await declaredTotal(invoice._id);
  const room = outstanding - declaredElsewhere;

  if (room <= 0) {
    throw conflict(
      'There is already a payment awaiting confirmation for the full amount of this invoice.',
      undefined,
      { reason: 'ALREADY_DECLARED' },
    );
  }

  /*
   * Refusing an over-declaration rather than clamping it. A school that
   * types ₹500,000 against a ₹5,000 invoice has made a mistake, and
   * silently recording a fifth of what they typed would hide it until an
   * operator confirmed a figure neither side meant.
   */
  if (data.amountPaise > room) {
    throw validationError(
      { amountPaise: `At most ${room} paise is outstanding on this invoice.` },
      'That is more than is outstanding on this invoice.',
    );
  }

  let payment;
  try {
    payment = await Payment.create({
      schoolId,
      number: await nextNumber('PAY'),
      invoiceId: invoice._id,
      status: PAYMENT_STATUS.DECLARED,
      currency: invoice.currency,
      amountPaise: data.amountPaise,
      method: data.method,
      reference: data.reference,
      paidOn: data.paidOn,
      notes: data.notes,
      declaredBy: ctx.actor?.id ?? null,
      declaredAt: new Date(),
    });
  } catch (err) {
    if (isDuplicate(err)) {
      throw conflict(
        'That reference has already been recorded against this invoice.',
        undefined,
        { reason: 'DUPLICATE_REFERENCE' },
      );
    }
    throw err;
  }

  await recordAudit({
    action: AUDIT_ACTION.PAYMENT_DECLARED,
    req,
    schoolId,
    target: { type: 'Payment', id: payment._id, publicId: payment.publicId, label: payment.number },
    context: {
      invoice: invoice.number,
      amountPaise: payment.amountPaise,
      method: payment.method,
      // The reference is a bank identifier, not a secret, and it is the one
      // thing an operator needs from this row to find the money.
      reference: payment.reference,
    },
  });

  return payment.toObject();
}

/** What is already claimed against an invoice and waiting to be checked. */
async function declaredTotal(invoiceObjectId) {
  const [row] = await Payment.aggregate([
    { $match: { invoiceId: invoiceObjectId, status: PAYMENT_STATUS.DECLARED } },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ]);

  return row?.total ?? 0;
}

export function listPayments({ schoolId, status, limit = 100 } = {}) {
  const filter = {};
  if (schoolId) filter.schoolId = oid(schoolId);
  if (status) filter.status = status;

  return Payment.find(filter)
    .populate('schoolId', 'name publicId')
    .populate('invoiceId', 'number totalPaise status dueOn')
    .sort({ status: 1, declaredAt: 1, createdAt: -1 })
    .limit(Math.min(Number(limit) || 100, 500))
    .lean();
}

/* -------------------------------------------------------------------------- */
/* 6 — the platform confirms it, and 7 — the term starts                      */
/* -------------------------------------------------------------------------- */

/**
 * Recompute what an invoice has been paid, from the payments themselves.
 *
 * **Summed, never incremented.** `amountPaidPaise += x` is correct exactly
 * once per payment and wrong every other time — a retried confirmation, a
 * double-clicked button or two operators on the same row would each credit
 * the school again. Summing the confirmed rows makes the operation
 * idempotent by construction rather than by remembering to guard it.
 */
async function settleInvoice(invoice) {
  const [row] = await Payment.aggregate([
    { $match: { invoiceId: invoice._id, status: PAYMENT_STATUS.CONFIRMED } },
    {
      $group: {
        _id: null,
        total: { $sum: { $ifNull: ['$confirmedAmountPaise', '$amountPaise'] } },
      },
    },
  ]);

  const paid = row?.total ?? 0;
  invoice.amountPaidPaise = paid;

  if (paid >= invoice.totalPaise && invoice.status !== INVOICE_STATUS.VOID) {
    invoice.status = INVOICE_STATUS.PAID;
    invoice.paidAt = invoice.paidAt ?? new Date();
  }

  await invoice.save();
  return invoice;
}

/**
 * The money arrived.
 *
 * The only step that starts a term, and the only one `payment.confirm`
 * guards. If this settles the invoice in full and there is a request behind
 * it, the subscription is created from the offer frozen on that request —
 * not from the catalogue, which may have moved since.
 */
export async function confirmPayment(ctx, id, data = {}, { req } = {}) {
  const existing = await Payment.findOne({ publicId: up(id) }).lean();
  if (!existing) throw notFound('Payment');

  if (existing.status === PAYMENT_STATUS.CONFIRMED) {
    throw conflict('That payment is already confirmed.');
  }

  if (existing.status === PAYMENT_STATUS.REJECTED) {
    throw conflict('That payment was rejected. The school has to declare it again.');
  }

  const invoice = await Invoice.findById(existing.invoiceId);
  if (!invoice) throw notFound('Invoice');

  if (invoice.status === INVOICE_STATUS.VOID) {
    throw conflict('That invoice was withdrawn. Reject the payment or raise a new invoice.');
  }

  /*
   * The transition itself is the lock.
   *
   * Reading the row, checking its status and then saving it leaves a window
   * two operators — or one operator and a double-clicked button — can both
   * get through, and both would go on to start a term. Filtering on
   * `status: DECLARED` inside the update means exactly one writer moves it;
   * everybody else gets nothing back and is told it is already done.
   *
   * It matters more here than almost anywhere else in the product, because
   * what is downstream of this line is a year of free service.
   */
  const payment = await Payment.findOneAndUpdate(
    { _id: existing._id, status: PAYMENT_STATUS.DECLARED },
    {
      $set: {
        status: PAYMENT_STATUS.CONFIRMED,
        confirmedBy: ctx.actor?.id ?? null,
        confirmedAt: new Date(),
        confirmedAmountPaise: data.amountPaise ?? existing.amountPaise,
      },
    },
    { new: true },
  );

  if (!payment) throw conflict('That payment is already confirmed.');

  await settleInvoice(invoice);

  await recordAudit({
    action: AUDIT_ACTION.PAYMENT_CONFIRMED,
    req,
    schoolId: payment.schoolId,
    target: { type: 'Payment', id: payment._id, publicId: payment.publicId, label: payment.number },
    context: {
      invoice: invoice.number,
      confirmedPaise: payment.confirmedAmountPaise,
      invoiceStatus: invoice.status,
    },
  });

  /*
   * Activation is attempted, never allowed to undo the confirmation.
   *
   * The money is confirmed by the line above and that fact must survive
   * whatever happens next. If starting the term fails — a unique index, a
   * dropped connection — the school has still paid us, and throwing here
   * would both lose the activation *and* refuse a retry, because the second
   * confirmation would be told the payment is already confirmed. So it is
   * caught, logged loudly, and reported as `activationPending`; the platform
   * can finish the job from the request's own screen.
   */
  let subscription = null;
  let activationPending = false;

  if (invoice.status === INVOICE_STATUS.PAID) {
    try {
      subscription = await activateFor(ctx, invoice, { req });
    } catch (err) {
      activationPending = true;
      log.error(
        { err, invoice: invoice.number, schoolId: String(invoice.schoolId) },
        'Payment confirmed but the term could not be started',
      );
    }
  }

  notify({
    event: NOTIFICATION_EVENT.PAYMENT_CONFIRMED,
    schoolId: String(payment.schoolId),
    notifyStaff: true,
    title: `Payment ${payment.number} confirmed`,
    body:
      invoice.status === INVOICE_STATUS.PAID
        ? `Thank you — ${invoice.number} is settled${subscription ? ' and your subscription is active.' : '.'}`
        : `Thank you — part of ${invoice.number} is settled.`,
    paymentId: payment.publicId,
  });

  return {
    payment: payment.toObject(),
    invoice: invoice.toObject(),
    subscription,
    activationPending,
  };
}

/**
 * Start the term for an invoice that is already settled.
 *
 * The manual half of the note above. Idempotent — a request that is already
 * `ACTIVATED` is left alone rather than given a second subscription — and
 * refused unless the money really is in, so it cannot be used as a way to
 * activate something nobody paid for.
 */
export async function activateSettledRequest(ctx, id, { req } = {}) {
  const request = await getRequest(id);

  if (request.status === REQUEST_STATUS.ACTIVATED) {
    throw conflict('That request is already activated.');
  }

  if (!request.invoiceId) throw conflict('That request has not been invoiced yet.');

  const invoice = await Invoice.findById(request.invoiceId);
  if (!invoice) throw notFound('Invoice');

  if (invoice.status !== INVOICE_STATUS.PAID) {
    throw conflict(
      `${invoice.number} is not settled. Confirm the payment first — activation follows the money, never the other way round.`,
    );
  }

  const subscription = await activateFor(ctx, invoice, { req });
  if (!subscription) throw conflict('There was nothing left to activate.');

  return subscription;
}

/**
 * A transfer an operator has already seen on a statement.
 *
 * The platform's own way in, and deliberately the *same* way in: it writes a
 * payment that is born confirmed rather than editing the invoice, so an
 * invoice has one history however it was settled. Before this, marking an
 * invoice paid mutated `amountPaidPaise` and left nothing saying who had
 * decided that or against which transfer.
 *
 * A reference is synthesised when none is given, because the uniqueness that
 * makes a school's declaration idempotent has to hold for this path too, and
 * an operator recording four part-payments by hand should not be refused the
 * fourth for having left a box empty.
 */
export async function recordConfirmedPayment(ctx, invoiceId, data = {}, { req } = {}) {
  const invoice = await Invoice.findOne({ publicId: up(invoiceId) });
  if (!invoice) throw notFound('Invoice');

  if (invoice.status === INVOICE_STATUS.VOID) throw conflict('That invoice was voided.');
  if (invoice.status === INVOICE_STATUS.PAID) throw conflict('That invoice is already settled.');

  const outstanding = Math.max(0, invoice.totalPaise - (invoice.amountPaidPaise ?? 0));
  const amountPaise = data.amountPaise ?? outstanding;

  if (amountPaise <= 0) throw conflict('There is nothing outstanding on that invoice.');

  if (amountPaise > outstanding) {
    throw validationError(
      { amountPaise: `At most ${outstanding} paise is outstanding on this invoice.` },
      'That is more than is outstanding on this invoice.',
    );
  }

  const payment = await Payment.create({
    schoolId: invoice.schoolId,
    number: await nextNumber('PAY'),
    invoiceId: invoice._id,
    status: PAYMENT_STATUS.CONFIRMED,
    currency: invoice.currency,
    amountPaise,
    method: data.method ?? 'OTHER',
    reference: data.reference ?? `MANUAL-${invoice.number}-${Date.now()}`,
    paidOn: data.paidAt ? new Date(data.paidAt) : new Date(),
    notes: data.notes,
    declaredBy: ctx.actor?.id ?? null,
    declaredAt: new Date(),
    confirmedBy: ctx.actor?.id ?? null,
    confirmedAt: new Date(),
    confirmedAmountPaise: amountPaise,
  });

  await settleInvoice(invoice);

  await recordAudit({
    action: AUDIT_ACTION.INVOICE_PAID,
    req,
    schoolId: invoice.schoolId,
    target: { type: 'Invoice', id: invoice._id, publicId: invoice.publicId, label: invoice.number },
    context: {
      amountPaise,
      total: invoice.totalPaise,
      method: payment.method,
      payment: payment.number,
    },
  });

  if (invoice.status === INVOICE_STATUS.PAID) {
    try {
      await activateFor(ctx, invoice, { req });
    } catch (err) {
      log.error(
        { err, invoice: invoice.number, schoolId: String(invoice.schoolId) },
        'Payment recorded but the term could not be started',
      );
    }
  }

  return invoice.toObject();
}

/** It never arrived, or it was not what they said. */
export async function rejectPayment(ctx, id, reason, { req } = {}) {
  const payment = await Payment.findOne({ publicId: up(id) });
  if (!payment) throw notFound('Payment');

  if (payment.status === PAYMENT_STATUS.CONFIRMED) {
    throw conflict(
      'That payment is already confirmed. Raise a credit note rather than unpicking it.',
    );
  }

  if (payment.status === PAYMENT_STATUS.REJECTED) {
    throw conflict('That payment is already rejected.');
  }

  payment.status = PAYMENT_STATUS.REJECTED;
  payment.rejectedBy = ctx.actor?.id ?? null;
  payment.rejectedAt = new Date();
  payment.rejectedReason = reason;
  await payment.save();

  await recordAudit({
    action: AUDIT_ACTION.PAYMENT_REJECTED,
    req,
    schoolId: payment.schoolId,
    target: { type: 'Payment', id: payment._id, publicId: payment.publicId, label: payment.number },
    context: { reason },
  });

  notify({
    event: NOTIFICATION_EVENT.PAYMENT_REJECTED,
    schoolId: String(payment.schoolId),
    notifyStaff: true,
    priority: NOTIFICATION_PRIORITY.HIGH,
    title: `We could not match payment ${payment.number}`,
    body: reason ?? 'Check the reference and record it again.',
    paymentId: payment.publicId,
  });

  return payment.toObject();
}

/**
 * Start the term a settled invoice paid for.
 *
 * Reads the offer frozen on the request, never the catalogue. Supersedes
 * whatever was live, which the unique index on `Subscription.liveFor`
 * enforces underneath as well.
 *
 * The dates are the part worth reading twice:
 *
 *   A **new** term starts today, because that is when the school paid for
 *   it, and runs for the years they bought.
 *
 *   A **renewal that arrives early** starts the day after the current term
 *   ends. A school that renews in March for an April expiry would otherwise
 *   lose the rest of March by being punctual, which is the wrong lesson to
 *   teach a customer.
 *
 * A **change of package** chains the same way, which is the generous reading
 * and the deliberately incomplete one: a school upgrading mid-term waits for
 * the new limits until the old term runs out. Starting it immediately would
 * mean crediting the unused remainder, and pro-rata credit is a feature with
 * its own arithmetic, its own rounding decisions and its own credit-note
 * record. Chaining never takes away something already paid for, so it is the
 * safe default until that feature exists.
 */
async function activateFor(ctx, invoice, { req } = {}) {
  const request = await SubscriptionRequest.findOne({ invoiceId: invoice._id });

  // A bare invoice with no request behind it — raised by hand against a
  // subscription the platform created directly. Nothing to activate.
  if (!request || !request.quoted) return null;

  if (request.status === REQUEST_STATUS.ACTIVATED) return null;

  const quoted = request.quoted;
  const previous = await Subscription.findOne({
    schoolId: request.schoolId,
    status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
  });

  const today = startOfToday();
  const previousEndsAt = previous?.endsOn ? new Date(previous.endsOn).getTime() : null;

  /*
   * Chain onto a term that is still running, start today otherwise. A
   * trial is never chained onto: a school that pays during its free week
   * starts its paid year now, and does not get the rest of the week added.
   */
  const chain =
    previous && !previous.isTrial && previousEndsAt != null && previousEndsAt > today.getTime();

  const startsOn = chain ? startOfToday(new Date(previousEndsAt + DAY_MS)) : today;
  const endsOn = endOfTerm(startsOn, quoted.years);

  if (previous) {
    previous.status = SUBSCRIPTION_STATUS.CANCELLED;
    previous.cancelledAt = new Date();
    previous.cancelledBy = ctx.actor?.id ?? null;
    previous.cancelledReason = chain
      ? 'Renewed; superseded by the new term.'
      : 'Replaced by a new subscription.';
    await previous.save();
  }

  const subscription = await Subscription.create({
    schoolId: request.schoolId,
    packageId: request.packageId,

    packageName: quoted.packageName,
    packageCode: quoted.packageCode,
    term: quoted.term,
    years: quoted.years,
    isTrial: false,

    currency: quoted.currency,
    pricePerYearPaise: quoted.pricePerYearPaise,
    discountPercent: quoted.discountPercent,
    grossPaise: quoted.grossPaise,
    netPaise: quoted.netPaise,
    setupFeePaise: quoted.setupFeePaise,

    limits: quoted.limits,
    features: quoted.features,

    status: SUBSCRIPTION_STATUS.ACTIVE,
    startsOn,
    endsOn,
    renewalDueOn: new Date(endsOn.getTime() - 30 * DAY_MS),
    expiryAction: EXPIRY_ACTION.GRACE,
    previousSubscriptionId: previous?._id ?? null,
    soldBy: ctx.actor?.id ?? null,
  });

  request.subscriptionId = subscription._id;
  request.status = REQUEST_STATUS.ACTIVATED;
  request.activatedAt = new Date();
  await request.save();

  await School.updateOne(
    { _id: request.schoolId },
    { $set: { features: quoted.features, status: SCHOOL_STATUS.ACTIVE } },
  );
  forgetAccess(request.schoolId);

  await recordAudit({
    action: AUDIT_ACTION.SUBSCRIPTION_CREATED,
    req,
    schoolId: request.schoolId,
    target: {
      type: 'Subscription',
      id: subscription._id,
      publicId: subscription.publicId,
      label: `${quoted.packageName} · ${quoted.years}y`,
    },
    context: {
      requestNumber: request.number,
      invoice: invoice.number,
      startsOn,
      endsOn,
      chainedOnto: chain ? previous?.publicId : null,
    },
  });

  notify({
    event: NOTIFICATION_EVENT.SUBSCRIPTION_ACTIVATED,
    schoolId: String(request.schoolId),
    notifyStaff: true,
    title: 'Your subscription is active',
    body: `${quoted.packageName} runs until ${endsOn.toISOString().slice(0, 10)}.`,
    subscriptionId: subscription.publicId,
  });

  log.info(
    { schoolId: String(request.schoolId), subscription: subscription.publicId },
    'Subscription activated from a confirmed payment',
  );

  return subscription.toObject();
}

export default {
  catalogueFor,
  createRequest,
  listRequests,
  getRequest,
  withdrawRequest,
  quoteRequest,
  rejectRequest,
  acceptQuotation,
  invoiceRequest,
  declarePayment,
  listPayments,
  confirmPayment,
  rejectPayment,
  recordConfirmedPayment,
  activateSettledRequest,
};
