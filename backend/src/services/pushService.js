/**
 * Web push (`PL-11`, `PA-07`).
 *
 * `NOTIFICATION_CHANNEL.PUSH` has been in the enum since M6 and nothing had
 * ever written it: every delivery row said `IN_APP`, which meant a parent only
 * learned their child had boarded if they happened to have the app open. This
 * is the second channel, and `notificationService` was built for exactly this —
 * the decision about who is told lives there, so adding a channel is one file
 * and one call.
 *
 * ### The whole thing is optional
 *
 * With `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` unset the app boots, the
 * inbox works, the live socket works, and every function here declines
 * politely. That is the same bargain `env.js` strikes for Google sign-in, and
 * for the same reason: push is a second copy of a notification that is already
 * stored and already displayed, so a deployment without keys loses a
 * convenience rather than a message.
 *
 * ### What is sent
 *
 * The rendered title and body, and nothing else. A push payload is encrypted in
 * transit but is then held by a vendor's push service and decrypted into an OS
 * notification store, so it is read by more parties than an API response is.
 * `notificationService` already renders the wording at creation time, so the
 * payload carries the same sentence a parent would read in the app — a child's
 * first name, a fleet number, a stop and a time — and never an identifier that
 * would let a holder of the payload ask the API for more. There is no student
 * id in it, no trip id, and no token.
 *
 * ### What a failure means
 *
 * A 404 or a 410 from the push service is the browser telling us the
 * subscription is gone: the user cleared site data, uninstalled the app, or the
 * service rotated it. That row is deleted, because retrying it for ever is how
 * a notifications table fills with addresses nobody lives at. Anything else —
 * a timeout, a 429, a 5xx — is the push service's problem and leaves the
 * subscription alone with a failure counter bumped.
 *
 * Nothing here ever throws into a caller. A notification that was successfully
 * stored and shown in-app must not be undone because a vendor's push endpoint
 * was slow.
 */
import webpush from 'web-push';

import { PushSubscription } from '../models/PushSubscription.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'push' });

if (env.pushEnabled) {
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
}

/** Whether this deployment can send at all. Read by the route and the service. */
export const enabled = () => env.pushEnabled;

/**
 * The public half of the key pair, for a browser to subscribe with.
 *
 * Public by design — it is the key the browser encrypts *to*, and it is useless
 * without the private half, which never leaves this process. Returning null
 * when push is off is what lets the client hide the feature rather than offer a
 * button that cannot work, exactly as the Google sign-in button hides itself.
 */
export const publicKey = () => (env.pushEnabled ? env.VAPID_PUBLIC_KEY : null);

/* -------------------------------------------------------------------------- */
/* Subscribing                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Record, or re-record, one browser's subscription.
 *
 * An upsert on `endpoint`, because a browser hands back the *same* endpoint
 * every time the page asks for its existing subscription, and the client
 * reconciles on every start so that a rotated key or a changed user is picked
 * up. Inserting instead would collide on the unique index on the second load of
 * the day; updating only would lose a genuinely new installation.
 *
 * `userId` and `schoolId` come from the authenticated principal, never from the
 * body. A client that could name the recipient of its own subscription could
 * aim another family's notifications at its own phone — which is the privacy
 * breach `notificationService` exists to prevent, arriving by the back door.
 *
 * @param {object} ctx    tenant context; `schoolId` may be null for a platform user
 * @param {object} params { endpoint, keys: { p256dh, auth }, userAgent, deviceId }
 * @param {object} options
 * @param {object} options.req  the authenticated request, for the principal
 */
export async function subscribe(ctx, params, { req } = {}) {
  const { endpoint, keys, userAgent, deviceId } = params;

  const subscription = await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      $set: {
        schoolId: ctx?.schoolId ?? null,
        userId: req.user.id,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        userAgent,
        deviceId: deviceId ?? null,
        /*
         * A re-subscription is also a recovery. Clearing the counter stops a
         * run of failures against an endpoint that has since come back from
         * reading as a problem for ever.
         */
        failureCount: 0,
        lastFailureAt: null,
        lastFailureStatus: null,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  /*
   * No audit entry, deliberately. `CLAUDE.md` asks for important
   * state-changing actions in the audit log; a browser registering itself for
   * notifications is neither important nor, at one write per app start per
   * installation, something the operational record should be buried under.
   * And the endpoint is a bearer capability, so an audit row would be the one
   * place it was copied to.
   */
  log.debug({ userId: String(req.user.id) }, 'Push subscription recorded');

  return { subscribed: true, id: String(subscription._id) };
}

/**
 * Forget a subscription.
 *
 * Scoped to the owner as well as the endpoint, so an endpoint is not a
 * capability to unsubscribe somebody else — the same rule `markRead` follows
 * for a notification id. A browser that has already lost its subscription asks
 * for this too, so deleting nothing is a success, not a 404.
 */
export async function unsubscribe(userId, endpoint) {
  const result = await PushSubscription.deleteOne({ userId, endpoint });
  return { removed: result.deletedCount ?? 0 };
}

/** Which installations a person has, for a "your devices" screen. Never the keys. */
export async function listFor(userId) {
  const rows = await PushSubscription.find({ userId })
    .select('userAgent deviceId lastSentAt failureCount createdAt')
    .sort({ createdAt: -1 })
    .lean();

  return rows.map((row) => ({
    id: String(row._id),
    userAgent: row.userAgent ?? null,
    deviceId: row.deviceId ?? null,
    lastSentAt: row.lastSentAt ?? null,
    failing: (row.failureCount ?? 0) > 0,
    since: row.createdAt,
  }));
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Send one payload to every installation belonging to each of these users.
 *
 * Returns a map of `userId -> 'SENT' | 'SKIPPED' | 'FAILED'`, which is exactly
 * what `notificationService` needs to stamp a per-recipient delivery row. The
 * three are meaningfully different and collapsing them would make the
 * notification record lie: SKIPPED is "this person has never turned push on",
 * which is a normal and permanent state for most staff accounts, while FAILED
 * is "they asked for this and did not get it".
 *
 * @param {object} params
 * @param {string|null} params.schoolId
 * @param {Array<{userId: string, payload: object}>} params.messages
 */
export async function sendToUsers({ schoolId, messages }) {
  if (!env.pushEnabled || messages.length === 0) return new Map();

  const userIds = messages.map((m) => m.userId);

  /*
   * One read for the whole fan-out rather than one per recipient. A boarding on
   * a bus of forty children is forty recipients, and forty round trips to find
   * out that thirty-eight of them have no subscription is the kind of cost that
   * only shows up once a school is real.
   */
  /*
   * Scoped by school *and* by the absence of one.
   *
   * A plain `schoolId: schoolId` equality is the obvious filter and it is
   * wrong: a platform operator subscribes while they have no tenant selected,
   * so their row is stamped `null`, and the notification that reaches them is
   * stamped with whichever school raised it. Equality would have dropped
   * exactly the people most likely to want an alert on their phone — and
   * silently, because a missing push looks identical to one nobody sent.
   *
   * Keeping the clause rather than filtering on `userId` alone is deliberate
   * even though the recipient list is already resolved by relationship
   * upstream: `CLAUDE.md` asks every school-owned read to carry its tenant, and
   * a query that works only because something else was careful is one that
   * stops working the first time a caller is careless.
   */
  const filter = { userId: { $in: userIds } };
  if (schoolId) filter.$or = [{ schoolId }, { schoolId: null }];

  const subscriptions = await PushSubscription.find(filter).lean();

  if (subscriptions.length === 0) {
    return new Map(messages.map((m) => [String(m.userId), 'SKIPPED']));
  }

  const byUser = new Map();
  for (const sub of subscriptions) {
    const key = String(sub.userId);
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push(sub);
  }

  const outcomes = new Map();
  const gone = [];

  await Promise.all(
    messages.map(async ({ userId, payload }) => {
      const key = String(userId);
      const subs = byUser.get(key);

      if (!subs?.length) {
        outcomes.set(key, 'SKIPPED');
        return;
      }

      const results = await Promise.all(subs.map((sub) => deliverOne(sub, payload, gone)));

      /*
       * One installation reaching them is reaching them. A parent with a stale
       * subscription on an old handset and a working one on their current
       * phone was told, and recording FAILED because the old one 410'd would
       * send somebody chasing a delivery that happened.
       */
      outcomes.set(key, results.some(Boolean) ? 'SENT' : 'FAILED');
    }),
  );

  if (gone.length) {
    const removed = await PushSubscription.deleteMany({ _id: { $in: gone } });
    log.info({ removed: removed.deletedCount }, 'Expired push subscriptions removed');
  }

  return outcomes;
}

/** One push to one endpoint. Never throws; collects dead endpoints into `gone`. */
async function deliverOne(sub, payload, gone) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
      JSON.stringify(payload),
      {
        /*
         * How long the push service holds the message for a phone that is off
         * or out of signal. A school bus notification is worth very little an
         * hour later — "Aarav boarded" delivered after he has been dropped off
         * is noise — so it is allowed to expire rather than arrive wrong.
         */
        TTL: 1800,
        urgency: payload.priority === 'CRITICAL' ? 'high' : 'normal',
      },
    );

    // Fire-and-forget: the stamp is operational detail, not part of delivery.
    void PushSubscription.updateOne({ _id: sub._id }, { $set: { lastSentAt: new Date() } }).catch(
      () => {},
    );

    return true;
  } catch (err) {
    const status = err?.statusCode ?? null;

    /*
     * 404/410 is the push service saying this endpoint no longer exists. It is
     * the only documented way to learn that, so it is the only thing that
     * removes a subscription — see the note on TTL indexes in the model.
     */
    if (status === 404 || status === 410) {
      gone.push(sub._id);
      return false;
    }

    void PushSubscription.updateOne(
      { _id: sub._id },
      {
        $inc: { failureCount: 1 },
        $set: { lastFailureAt: new Date(), lastFailureStatus: status },
      },
    ).catch(() => {});

    /*
     * The status and the user, never the endpoint and never the payload. The
     * endpoint is a capability to notify that browser and the payload carries a
     * child's name and whereabouts; `CLAUDE.md` forbids both in a log line.
     */
    log.warn({ status, userId: String(sub.userId) }, 'Push delivery failed');
    return false;
  }
}

export default { enabled, publicKey, subscribe, unsubscribe, listFor, sendToUsers };
