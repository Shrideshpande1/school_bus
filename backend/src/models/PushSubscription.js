/**
 * PushSubscription — one browser's standing permission to be interrupted (`PL-11`).
 *
 * The shape is not ours to choose. A browser hands the page a `PushSubscription`
 * containing an `endpoint` on its vendor's push service and two keys the server
 * must encrypt the payload with, and the Web Push protocol is defined in terms
 * of exactly those three values. This collection stores them and says who they
 * belong to.
 *
 * One row per *installation*, not per user and not per device. The same
 * caretaker on the same phone produces different subscriptions in Chrome and in
 * the installed home-screen app, and both should receive — a boarding alert
 * that only reaches the browser they are not using is worse than none, because
 * they will believe they were not told. So `endpoint` is the unique key and a
 * user may hold as many rows as they have installations.
 *
 * `schoolId` follows `Session`: present for everyone who belongs to a school,
 * and null for a platform operator, who belongs to none. It is denormalised
 * from the user rather than read back through a join because the fan-out in
 * `notificationService` resolves recipients by school and then has to find
 * their subscriptions in one query — and because a tenant-scoped resource that
 * cannot be filtered by `schoolId` without a join is one that eventually gets
 * filtered without it.
 *
 * ### Why there is no TTL index here
 *
 * A subscription does not expire on a clock; it expires when the push service
 * says so, with a 404 or a 410 on an attempted send. `pushService` deletes the
 * row at that moment. Sweeping on age instead would silently unsubscribe a
 * parent who had simply not been sent anything for a while — which, for a
 * parent whose child travels only in term time, is most of the year.
 */
import mongoose from 'mongoose';

const { Schema } = mongoose;

const pushSubscriptionSchema = new Schema(
  {
    /** Null for a platform operator, who belongs to no school. See above. */
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null, index: true },

    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    /**
     * The push service URL this browser listens on.
     *
     * Long by nature — Apple's and Mozilla's run well past 200 characters — so
     * the cap is generous rather than tight. It is a bearer capability: anyone
     * holding it can deliver a notification to that browser, which is why it is
     * never logged and never returned to a client other than the one that
     * supplied it.
     */
    endpoint: { type: String, required: true, unique: true, maxlength: 2048 },

    /**
     * The keys the payload is encrypted with (RFC 8291). `p256dh` is the
     * browser's public key and `auth` is a shared secret; without both, a
     * payload cannot be encrypted and the push is refused by the service.
     */
    keys: {
      p256dh: { type: String, required: true, maxlength: 255 },
      auth: { type: String, required: true, maxlength: 255 },
    },

    /** What the office would call this, when a user reviews their devices. */
    userAgent: { type: String, maxlength: 400 },

    /**
     * The crew app's device id, where there is one, so a push subscription can
     * be lined up with the phone that has been reporting positions. Not a
     * credential and not unique: see `models/BusDevice.js`.
     */
    deviceId: { type: String, maxlength: 128, default: null },

    lastSentAt: { type: Date, default: null },

    /**
     * Consecutive failures that were *not* a 404/410.
     *
     * A gone subscription is deleted outright. This counts the other kind — a
     * push service timing out, rate-limiting, or returning a 5xx — which is
     * worth seeing when somebody asks why a parent is not receiving anything,
     * and is deliberately not grounds for deleting a subscription the browser
     * still considers valid.
     */
    failureCount: { type: Number, default: 0 },
    lastFailureAt: { type: Date, default: null },
    lastFailureStatus: { type: Number, default: null },
  },
  { timestamps: true, collection: 'pushSubscriptions' },
);

/** The fan-out query: everyone being told about this event, in one read. */
pushSubscriptionSchema.index({ schoolId: 1, userId: 1 });

export const PushSubscription = mongoose.model('PushSubscription', pushSubscriptionSchema);
export default PushSubscription;
