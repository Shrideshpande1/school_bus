/**
 * What a school may do right now, decided by what it has paid for (`SA-26`).
 *
 * M11 built a subscription that expires and a sweep that notices. Nothing
 * read either. A school whose term ended a year ago carried on enrolling
 * students, because the only thing standing between a lapsed subscription
 * and full use of the product was a notification nobody had to open. This is
 * the thing that makes the term mean something.
 *
 * ## Two states, and no third one
 *
 * `OPEN` is everything the role allows. `RESTRICTED` is reads, safety, and
 * paying us. **There is no state in which a bus stops reporting, a child
 * cannot be marked aboard, or an emergency cannot be raised.** A lapsed
 * invoice is an accounting problem; a bus halfway through a route with forty
 * children on it is not, and the two must never be allowed to become the
 * same incident. That is a product decision with a safety rationale, and
 * `EXEMPT` below is where it is actually written down — the comment is not
 * the rule, the list is.
 *
 * ## Why a school with no subscription is open
 *
 * Absence of a record means nothing has been sold, not that nothing is
 * allowed. Every school that existed before billing shipped has no
 * subscription, and locking all of them out on deploy is the kind of
 * migration that takes a product down. New schools are put on a package —
 * trial or paid — as they are created, so "no subscription" describes
 * history rather than anything created from here on.
 *
 * ## Why this is not in `entitlementService`
 *
 * That answers "how many students may this school have". This answers "may
 * this school do anything at all". They are read at different moments by
 * different callers, and folding the second into the first would put a
 * subscription lookup on every seat check.
 */
import mongoose from 'mongoose';

import { School } from '../models/School.js';
import { Subscription } from '../models/Subscription.js';
import { ACCESS_STATE, SCHOOL_STATUS, SUBSCRIPTION_STATUS } from '../constants/domain.js';
import { termEndsAt } from '../utils/term.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));

const DAY_MS = 86_400_000;

/** Why a school is restricted. The client turns these into a sentence. */
export const ACCESS_REASON = Object.freeze({
  OK: 'OK',
  /** In its term, but close enough to the end to say so. */
  ENDING_SOON: 'ENDING_SOON',
  /** Past the end date and inside the grace the package granted. */
  IN_GRACE: 'IN_GRACE',
  /** Nothing has ever been sold to this school. */
  NEVER_SOLD: 'NEVER_SOLD',
  /** Sold, but the term has not started yet. */
  NOT_STARTED: 'NOT_STARTED',
  /** The term ran out, including any grace. */
  LAPSED: 'LAPSED',
  /** Cancelled, by us or by them. */
  CANCELLED: 'CANCELLED',
  /** A platform operator suspended the tenant itself. */
  SUSPENDED: 'SUSPENDED',
});

/* -------------------------------------------------------------------------- */
/* The exemptions                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Writes that a restricted school may still make.
 *
 * Matched against the path with the API prefix already stripped. Four
 * groups, and each one is here for a reason that is not commercial:
 *
 *   **Safety.** An emergency, a route deviation's explanation, a crew
 *   message to this run's parents. None of these can be made to wait for an
 *   accounts department.
 *
 *   **A trip already running.** Boarding, offboarding, absence, the
 *   offline outbox draining, the checklist, starting and ending the run, and
 *   the GPS the parents are watching. Stopping these mid-route would strand
 *   the reconciliation of children who are physically on a bus.
 *
 *   **Paying us.** The entire point of the restriction is that the school
 *   can lift it. A gate that blocks the renew button is a gate that has to
 *   be lifted by a support call.
 *
 *   **A person's own account.** Reading a notification, acknowledging an
 *   announcement, changing a password. None of it is school data.
 *
 * Deliberately **not** exempt: students, buses, routes, stops, classes,
 * users, assignments, contractors, devices, announcements, events, holidays,
 * timetables, files. Those are the ones that grow a school, and growing is
 * what a lapsed subscription stops.
 */
const EXEMPT = [
  // Paying us, and asking to be sold something.
  /^\/billing(\/|$)/,

  // Safety.
  /^\/emergencies(\/|$)/,
  /^\/route-deviations\/[^/]+\/reason$/,
  /^\/crew-messages(\/|$)/,
  /^\/trips\/[^/]+\/messages$/,
  // A parent or a teacher raising something is a safety channel too, and it
  // is not the family's bill that is unpaid.
  /^\/complaints(\/|$)/,

  // A trip that is already happening.
  /^\/trips\/attendance\/sync$/,
  /^\/trips\/[^/]+\/(start|end|checklist|students|board|offboard|absent|location)(\/|$)/,
  /^\/tracking(\/|$)/,

  // A person's own account.
  /^\/notifications(\/|$)/,
  /^\/me(\/|$)/,
  /^\/auth(\/|$)/,
];

/** Would this request be refused if the school were restricted? */
export function isExemptPath(path) {
  return EXEMPT.some((pattern) => pattern.test(path));
}

/** Methods that change nothing. A restricted school keeps all of its reads. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/* -------------------------------------------------------------------------- */
/* The decision                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A tiny in-process cache.
 *
 * This runs on every authenticated request, and the answer changes a handful
 * of times a year per school. Thirty seconds is short enough that a
 * confirmed payment is felt almost immediately and long enough to keep two
 * queries off the hot path; `forget` makes it immediate for the one school
 * whose state just changed, which is every path that matters.
 *
 * Deliberately not Redis: a cache miss here costs two indexed queries, and a
 * second network hop to avoid them would be slower than the thing it saves.
 * Staleness only ever errs towards letting a school work.
 */
const cache = new Map();
const TTL_MS = 30_000;

export function forgetAccess(schoolId) {
  if (schoolId) cache.delete(String(schoolId));
  else cache.clear();
}

const decided = (state, reason, extra = {}) => ({ state, reason, ...extra });

/**
 * Work it out from the records.
 *
 * @param {string} schoolId
 * @param {object} [options]
 * @param {Date} [options.now] for tests, which cannot wait a year
 */
export async function evaluateAccess(schoolId, { now = new Date() } = {}) {
  const [school, subscription, everSold] = await Promise.all([
    School.findById(schoolId).select('status name').lean(),
    Subscription.findOne({
      schoolId: oid(schoolId),
      status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
    }).lean(),
    Subscription.exists({ schoolId: oid(schoolId) }),
  ]);

  if (!school) {
    return decided(ACCESS_STATE.RESTRICTED, ACCESS_REASON.SUSPENDED, { schoolName: null });
  }

  const base = { schoolName: school.name, schoolStatus: school.status };

  /*
   * A deliberate suspension outranks everything. It is how a platform
   * operator stops a tenant for a reason that has nothing to do with money,
   * and a paid-up subscription must not override it.
   */
  if (school.status === SCHOOL_STATUS.SUSPENDED || school.status === SCHOOL_STATUS.CANCELLED) {
    return decided(ACCESS_STATE.RESTRICTED, ACCESS_REASON.SUSPENDED, base);
  }

  if (!subscription) {
    // Never sold anything: see the note at the top of the file.
    if (!everSold) return decided(ACCESS_STATE.OPEN, ACCESS_REASON.NEVER_SOLD, base);

    /*
     * Sold once and not now. Which of the ways it ended is worth saying,
     * because "renew" and "your term has not started yet" need different
     * sentences on the screen.
     */
    const last = await Subscription.findOne({ schoolId: oid(schoolId) })
      .sort({ createdAt: -1 })
      .select('status endsOn packageName')
      .lean();

    if (last?.status === SUBSCRIPTION_STATUS.PENDING) {
      return decided(ACCESS_STATE.RESTRICTED, ACCESS_REASON.NOT_STARTED, {
        ...base,
        subscription: last,
      });
    }

    return decided(
      ACCESS_STATE.RESTRICTED,
      last?.status === SUBSCRIPTION_STATUS.CANCELLED
        ? ACCESS_REASON.CANCELLED
        : ACCESS_REASON.LAPSED,
      { ...base, subscription: last },
    );
  }

  const summary = {
    publicId: subscription.publicId,
    packageName: subscription.packageName,
    status: subscription.status,
    isTrial: subscription.isTrial === true,
    endsOn: subscription.endsOn,
    startsOn: subscription.startsOn,
  };

  const endsAt = subscription.endsOn ? new Date(subscription.endsOn).getTime() : null;

  if (endsAt != null && now.getTime() > endsAt) {
    /*
     * Past the end date but the sweep has not run, or it ran and granted
     * grace. The same function the sweep uses, so the two can never disagree
     * about whether a school is still covered — see `utils/term.js`.
     */
    const graceEndsAt = termEndsAt(subscription);

    if (now.getTime() <= graceEndsAt) {
      return decided(ACCESS_STATE.OPEN, ACCESS_REASON.IN_GRACE, {
        ...base,
        subscription: summary,
        graceEndsOn: new Date(graceEndsAt),
      });
    }

    return decided(ACCESS_STATE.RESTRICTED, ACCESS_REASON.LAPSED, {
      ...base,
      subscription: summary,
    });
  }

  const daysLeft = endsAt == null ? null : Math.ceil((endsAt - now.getTime()) / DAY_MS);

  return decided(
    ACCESS_STATE.OPEN,
    daysLeft != null && daysLeft <= 30 ? ACCESS_REASON.ENDING_SOON : ACCESS_REASON.OK,
    { ...base, subscription: summary, daysRemaining: daysLeft },
  );
}

/** The cached form. Everything on the request path uses this. */
export async function accessFor(schoolId, { now, fresh = false } = {}) {
  const key = String(schoolId);

  if (!fresh && !now) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.decision;
  }

  const decision = await evaluateAccess(schoolId, { now });

  // A decision made against a pretend clock is never cached.
  if (!now) cache.set(key, { decision, expiresAt: Date.now() + TTL_MS });

  return decision;
}

/**
 * May this request proceed?
 *
 * Returns the decision either way; the middleware is what refuses. Split so
 * that `GET /billing/access` can ask the same question without pretending to
 * be a request that is about to be blocked.
 */
export async function mayProceed({ schoolId, method, path, now }) {
  const decision = await accessFor(schoolId, { now });

  if (decision.state === ACCESS_STATE.OPEN) return { allowed: true, decision };
  if (READ_METHODS.has(String(method).toUpperCase())) return { allowed: true, decision };
  if (isExemptPath(path)) return { allowed: true, decision };

  return { allowed: false, decision };
}

export default { evaluateAccess, accessFor, mayProceed, forgetAccess, isExemptPath, ACCESS_REASON };
