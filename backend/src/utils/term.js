/**
 * When a term is actually over.
 *
 * Two places need this answer and they must not disagree: the nightly sweep,
 * which decides when to mark a subscription `EXPIRED`, and the access gate,
 * which decides on every request whether a school may still create records.
 * If the sweep thought grace had run out and the gate thought it had not,
 * a school would be refused a write by one and told it was fine by the
 * other — a bug that only appears for the fourteen days a year it can.
 */
import { EXPIRY_ACTION } from '../constants/domain.js';

const DAY_MS = 86_400_000;

/**
 * The instant a subscription stops being worth anything.
 *
 * Grace is counted **from the end of the term**, not from today, so a sweep
 * that did not run for a week does not hand out a week of extra service.
 *
 * `EXPIRY_ACTION.SUSPEND` means no grace at all. That is the difference
 * between the two actions and it had quietly stopped being one: when the
 * sweep set `School.status` the actions differed by what they did to the
 * school, and now that they do not, grace is the only thing left to differ
 * by. A package sold on "it stops the day it stops" gets exactly that.
 *
 * @param {{endsOn?: Date|string, graceDays?: number, expiryAction?: string}} subscription
 * @returns {number|null} epoch milliseconds, or null if the term has no end
 */
export function termEndsAt(subscription) {
  if (!subscription?.endsOn) return null;

  const endsAt = new Date(subscription.endsOn).getTime();
  if (subscription.expiryAction === EXPIRY_ACTION.SUSPEND) return endsAt;

  return endsAt + (subscription.graceDays ?? 0) * DAY_MS;
}

export default { termEndsAt };
