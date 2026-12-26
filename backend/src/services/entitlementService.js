/**
 * Entitlements — what a school's package actually lets it do (`SA-10`).
 *
 * `School.features` has carried six flags since M2 and **nothing read them**.
 * A capability switch that nothing reads is not a capability switch; it is a
 * field. This is the thing that reads them, and the thing that counts seats
 * against a limit.
 *
 * Two rules, and both are deliberate:
 *
 *   **A school with no subscription is not crippled.** Absence of a record
 *   means unlimited, not zero. The alternative — every existing school
 *   locked out the moment billing shipped — is the kind of migration that
 *   takes a product down, and "we have not sold them anything yet" is not a
 *   reason to stop a bus.
 *
 *   **Seats are counted live.** Against the records that exist now, not
 *   against a high-water mark, so a school that retires a bus gets the seat
 *   back. Counting is two indexed queries and happens on creation only.
 */
import mongoose from 'mongoose';

import { Subscription } from '../models/Subscription.js';
import { School } from '../models/School.js';
import { Student } from '../models/Student.js';
import { Bus } from '../models/Bus.js';
import { User } from '../models/User.js';

import { conflict, forbidden } from '../errors/AppError.js';
import { ENTITLEMENT, SUBSCRIPTION_STATUS, USER_STATUS } from '../constants/domain.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/** The subscription that is actually running, or null. */
export function liveSubscriptionFor(schoolId) {
  return Subscription.findOne({
    schoolId: oid(schoolId),
    status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
  }).lean();
}

/**
 * What this school may use.
 *
 * Reads the subscription's **snapshot**, never the package — a catalogue
 * edit must not silently widen or narrow what a school already bought. Falls
 * back to the school's own `features` where there is no subscription, which
 * is what every school has today.
 */
export async function entitlementsFor(schoolId) {
  const [subscription, school] = await Promise.all([
    liveSubscriptionFor(schoolId),
    School.findById(schoolId).select('features status').lean(),
  ]);

  if (!subscription) {
    return {
      source: 'school',
      features: school?.features ?? {},
      // No subscription means nothing has been sold, which means nothing has
      // been limited. See the note at the top.
      limits: { maxStudents: null, maxBuses: null, maxStaff: null },
      subscription: null,
    };
  }

  return {
    source: 'subscription',
    features: subscription.features ?? {},
    limits: subscription.limits ?? {},
    subscription,
  };
}

/* -------------------------------------------------------------------------- */
/* Features                                                                   */
/* -------------------------------------------------------------------------- */

/** Is this feature on for this school? */
export async function hasFeature(schoolId, feature) {
  const { features } = await entitlementsFor(schoolId);
  // An unknown feature name is on: a typo should not silently disable a
  // screen, it should be found by the test that names the real flag.
  return features[feature] !== false;
}

/**
 * Refuse unless the feature is on.
 *
 * `forbidden` rather than `notFound`: a school that cannot use advanced
 * reports should be told so, because the answer is "upgrade", not "this does
 * not exist". That is the opposite of the tenant rules, and deliberately —
 * there is nothing to disclose here.
 */
export async function assertFeature(schoolId, feature, label) {
  if (await hasFeature(schoolId, feature)) return;

  throw forbidden(
    `${label ?? 'That feature'} is not included in this school's package.`,
    { feature },
  );
}

/* -------------------------------------------------------------------------- */
/* Seats                                                                      */
/* -------------------------------------------------------------------------- */

const COUNTERS = {
  [ENTITLEMENT.STUDENTS]: (schoolId) =>
    Student.countDocuments({ schoolId: oid(schoolId), isActive: { $ne: false } }),

  [ENTITLEMENT.BUSES]: (schoolId) =>
    Bus.countDocuments({ schoolId: oid(schoolId), retiredAt: null }),

  [ENTITLEMENT.STAFF]: (schoolId) =>
    User.countDocuments({
      schoolId: oid(schoolId),
      status: { $in: [USER_STATUS.ACTIVE, USER_STATUS.PENDING_INVITE] },
      role: { $nin: ['PARENT'] },
    }),
};

const LABEL = {
  [ENTITLEMENT.STUDENTS]: 'students',
  [ENTITLEMENT.BUSES]: 'buses',
  [ENTITLEMENT.STAFF]: 'staff accounts',
};

/** How many of each seat are used, and how many are allowed. */
export async function usageFor(schoolId) {
  const { limits, subscription, source } = await entitlementsFor(schoolId);

  const [students, buses, staff] = await Promise.all([
    COUNTERS[ENTITLEMENT.STUDENTS](schoolId),
    COUNTERS[ENTITLEMENT.BUSES](schoolId),
    COUNTERS[ENTITLEMENT.STAFF](schoolId),
  ]);

  const line = (used, limit) => ({
    used,
    limit: limit ?? null,
    remaining: limit == null ? null : Math.max(0, limit - used),
    // A school at its limit is not over it; the warning is for the screen.
    atLimit: limit != null && used >= limit,
  });

  return {
    source,
    subscription,
    students: line(students, limits.maxStudents),
    buses: line(buses, limits.maxBuses),
    staff: line(staff, limits.maxStaff),
  };
}

/**
 * Refuse a creation that would exceed a seat limit.
 *
 * Called from the services that create the thing, not from a route, so that
 * every path to a new student meets the same rule — including the bulk
 * import that `SC-20` will eventually add.
 *
 * `conflict` rather than `forbidden`: the caller is allowed to do this, and
 * the obstacle is a number they can change by removing something or buying
 * more. The details carry both figures so a screen can say which.
 */
export async function assertSeatAvailable(schoolId, entitlement, { adding = 1 } = {}) {
  const { limits } = await entitlementsFor(schoolId);
  const limit = limits?.[entitlement];

  // Unlimited.
  if (limit == null) return;

  const used = await COUNTERS[entitlement](schoolId);
  if (used + adding <= limit) return;

  throw conflict(
    `This school's package allows ${limit} ${LABEL[entitlement]} and ${used} are in use.`,
    undefined,
    { entitlement, limit, used, adding },
  );
}

export default {
  entitlementsFor,
  liveSubscriptionFor,
  hasFeature,
  assertFeature,
  usageFor,
  assertSeatAvailable,
};
