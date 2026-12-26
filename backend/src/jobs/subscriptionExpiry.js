/**
 * Subscription and trial expiry (`SA-09`, `SA-19`).
 *
 * `School.status` defaulted to `TRIAL` and nothing stored an end date, so a
 * trial never ended. This is the thing that ends it — and that warns before
 * it does, because a school whose transport software stops on a Monday
 * morning with no notice is a school that will not renew.
 *
 * It escalates, once per stage, exactly like the document-expiry sweep:
 *
 *   30 days  the renewal conversation should start
 *   7 days   said again, more urgently
 *   lapsed   the term has run out; what happens next is `expiryAction`
 *
 * **Nothing is ever deleted and nobody is locked out mid-journey.** A lapsed
 * subscription is marked `EXPIRED` and `accessService` reads that: the
 * school keeps every read, every safety action and every trip already
 * running, and loses the ability to create new records until it renews. The
 * children on a bus right now are not an accounting problem.
 *
 * **It no longer touches `School.status`.** It used to set `SUSPENDED` on
 * `EXPIRY_ACTION.SUSPEND`, and `authService` refuses a sign-in to any school
 * that is not operational — so the one account able to renew, the school
 * administrator, was locked out of the renewal screen by the lapse itself.
 * The two concepts had been conflated: a *suspension* is a deliberate act by
 * a platform operator against a tenant, with a reason, and a *lapse* is an
 * unpaid invoice. They need different consequences, and now have them.
 */
import { Subscription } from '../models/Subscription.js';
import { logger } from '../config/logger.js';
import { notify } from '../services/notificationService.js';
import { forgetAccess } from '../services/accessService.js';
import { termEndsAt } from '../utils/term.js';
import {
  NOTIFICATION_EVENT,
  NOTIFICATION_PRIORITY,
  SUBSCRIPTION_STATUS,
} from '../constants/domain.js';

const log = logger.child({ module: 'subscriptionExpiry' });

const DAY_MS = 86_400_000;

export const STAGES = Object.freeze([
  { key: 'LAPSED', days: 0, priority: NOTIFICATION_PRIORITY.HIGH },
  { key: 'WEEK', days: 7, priority: NOTIFICATION_PRIORITY.HIGH },
  { key: 'MONTH', days: 30, priority: NOTIFICATION_PRIORITY.NORMAL },
]);

/** Which stage a subscription is in, or null if it is not due yet. */
export function stageFor(endsOn, now = new Date()) {
  if (!endsOn) return null;

  const daysLeft = Math.floor((new Date(endsOn).getTime() - now.getTime()) / DAY_MS);

  if (daysLeft < 0) return STAGES[0];
  if (daysLeft <= 7) return STAGES[1];
  if (daysLeft <= 30) return STAGES[2];
  return null;
}

/**
 * Stamped with the stage's own boundary rather than with "now", so a nightly
 * sweep reports each stage once instead of reporting the same subscription
 * thirty times — the failure that makes people turn alerting off.
 */
function alreadyReported(subscription, stage, now) {
  if (!subscription.expiryNotifiedAt) return false;

  const boundary = new Date(new Date(subscription.endsOn).getTime() - stage.days * DAY_MS);
  return subscription.expiryNotifiedAt >= boundary && subscription.expiryNotifiedAt <= now;
}

function wording(subscription, stage) {
  const what = subscription.status === SUBSCRIPTION_STATUS.TRIAL ? 'Your trial' : 'Your subscription';

  if (stage.key === 'LAPSED') return `${what} has ended.`;
  if (stage.key === 'WEEK') return `${what} ends within a week.`;
  return `${what} ends within a month.`;
}

/**
 * One pass.
 *
 * @param {object} [options]
 * @param {Date} [options.now] for tests, which cannot wait a month
 */
export async function sweepExpiringSubscriptions({ now = new Date() } = {}) {
  const horizon = new Date(now.getTime() + 30 * DAY_MS);

  const due = await Subscription.find({
    status: { $in: [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE] },
    endsOn: { $ne: null, $lte: horizon },
  }).lean();

  if (due.length === 0) return { checked: 0, notified: 0, expired: 0, restricted: 0 };

  let notified = 0;
  let expired = 0;
  let restricted = 0;

  for (const subscription of due) {
    const stage = stageFor(subscription.endsOn, now);
    if (!stage) continue;

    /* Warn ---------------------------------------------------------------- */

    if (!alreadyReported(subscription, stage, now)) {
      notify({
        event: NOTIFICATION_EVENT.SUBSCRIPTION_EXPIRING,
        schoolId: String(subscription.schoolId),
        notifyStaff: true,
        title: 'Your subscription needs renewing',
        body: wording(subscription, stage),
        priority: stage.priority,
        subscriptionId: subscription.publicId,
      });

      await Subscription.updateOne(
        { _id: subscription._id },
        {
          $set: {
            expiryNotifiedAt: new Date(
              new Date(subscription.endsOn).getTime() - stage.days * DAY_MS,
            ),
          },
        },
      );

      notified += 1;
    }

    /* Act ------------------------------------------------------------------ */

    if (stage.key !== 'LAPSED') continue;

    // Shared with the access gate, so the two can never disagree about
    // whether a school is still inside its grace. See `utils/term.js`.
    if (now.getTime() < termEndsAt(subscription)) continue;

    await Subscription.updateOne(
      { _id: subscription._id, schoolId: subscription.schoolId },
      { $set: { status: SUBSCRIPTION_STATUS.EXPIRED } },
    );
    expired += 1;
    restricted += 1;

    /*
     * The school itself is left alone. `accessService` reads the expired
     * subscription and restricts writes from the next request; a school
     * administrator can still sign in, still read everything, and still
     * reach Billing to renew — which is the whole point of restricting them
     * rather than suspending them.
     */
    forgetAccess(subscription.schoolId);
  }

  if (notified || expired) {
    log.info({ checked: due.length, notified, expired, restricted }, 'Subscription expiry sweep');
  }

  return { checked: due.length, notified, expired, restricted };
}

export default { sweepExpiringSubscriptions, stageFor, STAGES };
