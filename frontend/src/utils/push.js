/**
 * Web push, from the browser's side (`PL-11`, `PA-07`).
 *
 * Three things have to line up before a parent's phone can buzz: a service
 * worker (`utils/serviceWorker.js`), the operating system's permission, and a
 * subscription the server knows about. They expire independently and in
 * different places — the user can revoke permission in browser settings, the
 * browser can rotate or drop the subscription on its own, and the server row
 * can be deleted when a push service answers 410. Nothing notifies the other
 * two when one of them changes.
 *
 * So this module does not track state; it reconciles. `syncPushSubscription`
 * runs on every app start, reads what actually exists right now, and makes the
 * server agree with it. That is the only approach that survives the four ways
 * this falls out of step, and it is cheap — one upsert keyed on an endpoint the
 * browser hands back unchanged.
 *
 * It never asks for permission on its own. A permission prompt fired on load is
 * the prompt everybody denies, and a denial is close to permanent: browsers do
 * not ask twice, and a parent who blocked notifications on their first visit
 * cannot be told their child was not on the bus without finding a settings
 * screen. So `enablePush` exists, it is called from a button, and the button
 * says what it is for.
 */
import { api, unwrap } from '../api/client.js';
import { activeRegistration } from './serviceWorker.js';

/**
 * VAPID keys travel as base64url and `pushManager.subscribe` wants raw bytes.
 *
 * Not `atob` on the value directly: base64url swaps `+/` for `-_` and drops the
 * padding, so the standard decoder rejects roughly three keys in four. This is
 * the conversion every Push API example carries for that reason.
 */
function applicationServerKey(base64) {
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Whether this browser could do push at all, before asking anything of it. */
export const pushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

/** 'default' (never asked), 'granted', 'denied', or 'unsupported'. */
export const pushPermission = () => (pushSupported() ? Notification.permission : 'unsupported');

/** Whether the server has web push configured. Null is "could not ask". */
export async function pushAvailable() {
  try {
    const { enabled, publicKey } = unwrap(await api.get('/push/key'));
    return enabled && publicKey ? publicKey : null;
  } catch {
    return null;
  }
}

/**
 * Hand the current subscription to the server, creating one if we may.
 *
 * `requestPermission` is false by default, which is what makes this safe to run
 * on every start: with permission already granted it quietly re-registers, and
 * without it it does nothing at all rather than throwing a dialog at somebody
 * who was opening the app to look at a bus.
 *
 * Returns the subscription's permission state so a caller can render from it.
 */
export async function syncPushSubscription({ requestPermission = false, deviceId } = {}) {
  if (!pushSupported()) return 'unsupported';

  const registration = await activeRegistration();
  // No worker, no push: the two are the same mechanism. A development build
  // registers none by design, so this is the normal answer there.
  if (!registration) return 'unsupported';

  const serverKey = await pushAvailable();
  if (!serverKey) return 'unavailable';

  if (Notification.permission === 'denied') return 'denied';

  if (Notification.permission !== 'granted') {
    if (!requestPermission) return 'default';
    const granted = await Notification.requestPermission();
    if (granted !== 'granted') return granted;
  }

  const subscription = await currentSubscription(registration, serverKey);
  if (!subscription) return 'unavailable';

  const json = subscription.toJSON();

  await api.post('/push/subscriptions', {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    userAgent: navigator.userAgent?.slice(0, 400),
    ...(deviceId ? { deviceId } : {}),
  });

  return 'granted';
}

/**
 * The browser's subscription for *this* server's key.
 *
 * An existing subscription made against a different VAPID key cannot be reused
 * and `subscribe()` refuses to replace it — it throws `InvalidStateError` and
 * leaves the browser stuck with a subscription nobody can send to. Rotating the
 * server's keys, or pointing a development browser at a second stack, is enough
 * to land there, so the old one is discarded and a fresh one taken rather than
 * reporting a failure the user has no way to clear.
 */
async function currentSubscription(registration, serverKey) {
  const key = applicationServerKey(serverKey);

  try {
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      const sameKey =
        existing.options?.applicationServerKey &&
        new Uint8Array(existing.options.applicationServerKey).every((b, i) => b === key[i]);

      if (sameKey) return existing;
      await existing.unsubscribe();
    }

    return await registration.pushManager.subscribe({
      // Required by every browser: a push must result in something the user
      // sees. A silent push is how a site gets its permission revoked.
      userVisibleOnly: true,
      applicationServerKey: key,
    });
  } catch {
    return null;
  }
}

/** Ask, then register. Called from a button, never from an effect. */
export const enablePush = (options = {}) =>
  syncPushSubscription({ ...options, requestPermission: true });

/**
 * Stop notifications on this installation.
 *
 * Both halves, and the server's first. If the browser's subscription were
 * dropped first and the request then failed, the server would be left pushing
 * at an endpoint nobody is listening on until the push service gets round to
 * answering 410 — and the user, who asked to be left alone, would have no way
 * to try again.
 */
export async function disablePush() {
  const registration = await activeRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return true;

  try {
    await api.post('/push/unsubscribe', { endpoint: subscription.endpoint });
  } catch {
    return false;
  }

  await subscription.unsubscribe();
  return true;
}

export default syncPushSubscription;
