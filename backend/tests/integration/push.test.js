/**
 * Web push subscriptions (`PL-11`, `PA-07`).
 *
 * Two properties matter here, and the happy path is neither of them.
 *
 * A push endpoint is a bearer capability: anyone holding one can make somebody
 * else's phone buzz. So the server must take the owner from the token and never
 * from the body, and holding an endpoint must not be enough to attach it to, or
 * detach it from, another account. That is the privacy rule
 * `notificationService` exists to enforce, arriving by a different door.
 *
 * And the whole feature is optional. The suite runs with no VAPID keys — which
 * is exactly how a deployment that has not generated any runs — so these tests
 * also pin the promise `CLAUDE.md` makes for Google sign-in and `env.js` makes
 * for push: with the keys unset the app boots, notifications are still created,
 * still stored and still delivered in-app, and only the lock-screen copy is
 * absent.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';

import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { api, base, login, authed } from '../helpers/api.js';
import { PushSubscription } from '../../src/models/PushSubscription.js';
import { Notification } from '../../src/models/Notification.js';
import * as pushService from '../../src/services/pushService.js';
import { deliver } from '../../src/services/notificationService.js';
import { NOTIFICATION_EVENT, NOTIFICATION_CHANNEL } from '../../src/constants/domain.js';

let fx;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
});

/** A subscription shaped the way a real browser hands one to the page. */
let endpointCounter = 0;
const subscriptionBody = (overrides = {}) => {
  endpointCounter += 1;
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/test-endpoint-${endpointCounter}`,
    keys: {
      p256dh: 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oYhIO4475rds',
      auth: '5I2Bu2oKdyy9CwL8QVF0NQ',
    },
    userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
    ...overrides,
  };
};

describe('subscribing', () => {
  it('records the subscription against the signed-in user and their school', async () => {
    const { accessToken } = await login('parent@alpha.test');

    const res = await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());

    expect(res.status).toBe(200);
    expect(res.body.data.subscribed).toBe(true);

    const stored = await PushSubscription.findOne({ userId: fx.parentA._id }).lean();
    expect(stored).toBeTruthy();
    expect(String(stored.schoolId)).toBe(String(fx.schoolA._id));
    expect(stored.keys.auth).toBe('5I2Bu2oKdyy9CwL8QVF0NQ');
  });

  /**
   * The one that matters. A client that could name the recipient of its own
   * subscription could aim another family's notifications at its own handset.
   */
  it('ignores a userId in the body and uses the authenticated principal', async () => {
    const { accessToken } = await login('parent@alpha.test');

    await authed(accessToken)
      .post('/push/subscriptions')
      .send({ ...subscriptionBody(), userId: String(fx.adminA._id) });

    const mine = await PushSubscription.countDocuments({ userId: fx.parentA._id });
    const theirs = await PushSubscription.countDocuments({ userId: fx.adminA._id });

    expect(mine).toBe(1);
    expect(theirs).toBe(0);
  });

  /**
   * The browser hands back the *same* endpoint every time the page asks for its
   * existing subscription, and `utils/push.js` reconciles on every app start.
   * Inserting would collide on the unique index by the second load of the day.
   */
  it('upserts a repeated endpoint rather than creating a second row', async () => {
    const { accessToken } = await login('parent@alpha.test');
    const body = subscriptionBody();

    await authed(accessToken).post('/push/subscriptions').send(body);
    await authed(accessToken)
      .post('/push/subscriptions')
      .send({ ...body, keys: { ...body.keys, auth: 'rotated-auth-secret' } });

    const rows = await PushSubscription.find({ userId: fx.parentA._id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].keys.auth).toBe('rotated-auth-secret');
  });

  /**
   * One row per installation, not per user. The same person in a browser and in
   * the installed home-screen app is two subscriptions, and an alert that only
   * reaches the one they are not using is worse than none — they will believe
   * they were never told.
   */
  it('keeps one row per installation for the same person', async () => {
    const { accessToken } = await login('parent@alpha.test');

    await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());
    await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());

    expect(await PushSubscription.countDocuments({ userId: fx.parentA._id })).toBe(2);
  });

  it('refuses a body that is not a subscription', async () => {
    const { accessToken } = await login('parent@alpha.test');

    const res = await authed(accessToken)
      .post('/push/subscriptions')
      .send({ endpoint: 'not-a-url', keys: { p256dh: 'x' } });

    expect(res.status).toBe(422);
  });

  it('refuses an unauthenticated caller', async () => {
    const res = await api().post(`${base}/push/subscriptions`).send(subscriptionBody());

    expect(res.status).toBe(401);
  });
});

describe('listing and removing', () => {
  it('lists this person’s installations without ever returning the keys', async () => {
    const { accessToken } = await login('parent@alpha.test');
    await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());

    const res = await authed(accessToken).get('/push/subscriptions');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(JSON.stringify(res.body.data)).not.toContain('5I2Bu2oKdyy9CwL8QVF0NQ');
    expect(res.body.data[0].userAgent).toContain('Android');
  });

  it('shows one person nothing of another’s', async () => {
    const parent = await login('parent@alpha.test');
    const admin = await login('admin@alpha.test');

    await authed(parent.accessToken).post('/push/subscriptions').send(subscriptionBody());

    const res = await authed(admin.accessToken).get('/push/subscriptions');
    expect(res.body.data).toHaveLength(0);
  });

  it('removes the caller’s own subscription', async () => {
    const { accessToken } = await login('parent@alpha.test');
    const body = subscriptionBody();
    await authed(accessToken).post('/push/subscriptions').send(body);

    const res = await authed(accessToken)
      .post('/push/unsubscribe')
      .send({ endpoint: body.endpoint });

    expect(res.status).toBe(200);
    expect(res.body.data.removed).toBe(1);
    expect(await PushSubscription.countDocuments({ userId: fx.parentA._id })).toBe(0);
  });

  /**
   * An endpoint is not a capability to unsubscribe its owner. The same rule
   * `markRead` follows for a notification id.
   */
  it('does not let one person remove another’s, even knowing the endpoint', async () => {
    const parent = await login('parent@alpha.test');
    const admin = await login('admin@alpha.test');
    const body = subscriptionBody();

    await authed(parent.accessToken).post('/push/subscriptions').send(body);

    const res = await authed(admin.accessToken)
      .post('/push/unsubscribe')
      .send({ endpoint: body.endpoint });

    expect(res.status).toBe(200);
    expect(res.body.data.removed).toBe(0);
    expect(await PushSubscription.countDocuments({ userId: fx.parentA._id })).toBe(1);
  });

  /** A browser that has already lost its subscription asks for this too. */
  it('treats removing something that is not there as a success', async () => {
    const { accessToken } = await login('parent@alpha.test');

    const res = await authed(accessToken)
      .post('/push/unsubscribe')
      .send({ endpoint: 'https://fcm.googleapis.com/fcm/send/never-existed' });

    expect(res.status).toBe(200);
    expect(res.body.data.removed).toBe(0);
  });
});

describe('tenant isolation', () => {
  /**
   * The fan-out reads subscriptions by school and user together. A row stamped
   * with the wrong school would be invisible to its owner's own notifications,
   * and the only symptom would be a parent quietly receiving nothing.
   */
  it('stamps the school from the principal, so two schools never share a row', async () => {
    const a = await login('parent@alpha.test');
    const b = await login('parent@beta.test');

    await authed(a.accessToken).post('/push/subscriptions').send(subscriptionBody());
    await authed(b.accessToken).post('/push/subscriptions').send(subscriptionBody());

    const inA = await PushSubscription.find({ schoolId: fx.schoolA._id }).lean();
    const inB = await PushSubscription.find({ schoolId: fx.schoolB._id }).lean();

    expect(inA).toHaveLength(1);
    expect(inB).toHaveLength(1);
    expect(String(inA[0].userId)).toBe(String(fx.parentA._id));
    expect(String(inB[0].userId)).toBe(String(fx.parentB._id));
  });

  /**
   * A platform operator belongs to no school, and is the person most likely to
   * want an alert on their phone at the moment they have no tenant selected.
   * A required `schoolId` would have refused them outright.
   */
  it('accepts a platform operator, with no school', async () => {
    const { accessToken } = await login('ops@platform.test');

    const res = await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());

    expect(res.status).toBe(200);
    const stored = await PushSubscription.findOne({ userId: fx.systemAdmin._id }).lean();
    expect(stored.schoolId).toBeNull();
  });
});

/**
 * The promise `env.js` makes: with no VAPID keys the app runs, and only the
 * lock-screen copy is missing. The suite has none, so this is that deployment.
 */
describe('with no VAPID keys configured', () => {
  it('reports push as unavailable instead of offering a key', async () => {
    const { accessToken } = await login('parent@alpha.test');

    const res = await authed(accessToken).get('/push/key');

    expect(res.status).toBe(200);
    expect(res.body.data.enabled).toBe(false);
    expect(res.body.data.publicKey).toBeNull();
  });

  it('declines to send rather than throwing', async () => {
    const outcomes = await pushService.sendToUsers({
      schoolId: fx.schoolA._id,
      messages: [{ userId: fx.parentA._id, payload: { title: 'x', body: 'y' } }],
    });

    expect(outcomes.size).toBe(0);
  });

  /**
   * The regression this guards is the one that would hurt: a notification that
   * fails, or silently loses its in-app copy, because the push half is not
   * configured. The stored row is the record; push is only the nudge.
   */
  it('still creates and delivers the notification in-app', async () => {
    const result = await deliver({
      event: NOTIFICATION_EVENT.ANNOUNCEMENT,
      schoolId: String(fx.schoolA._id),
      userIds: [String(fx.parentA._id)],
      title: 'Early closure',
      body: 'Buses leave at 12:30 today.',
    });

    expect(result.created).toBe(1);

    const stored = await Notification.findOne({ userId: fx.parentA._id }).lean();
    expect(stored.title).toBe('Early closure');
    expect(stored.deliveries).toHaveLength(1);
    expect(stored.deliveries[0].channel).toBe(NOTIFICATION_CHANNEL.IN_APP);
    expect(stored.deliveries[0].status).toBe('SENT');
  });

  /**
   * Still accepts subscriptions while the keys are absent, deliberately. A
   * school that turns push on next week should find its parents already
   * registered rather than having to ask every one of them again.
   */
  it('still accepts a subscription, so switching push on later needs no re-opt-in', async () => {
    const { accessToken } = await login('parent@alpha.test');

    const res = await authed(accessToken).post('/push/subscriptions').send(subscriptionBody());

    expect(res.status).toBe(200);
    expect(await PushSubscription.countDocuments({ userId: fx.parentA._id })).toBe(1);
  });
});
