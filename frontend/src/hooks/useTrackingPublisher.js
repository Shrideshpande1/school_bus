/**
 * Publishing the bus position.
 *
 * This is the client half of live tracking, and until now it did not exist.
 * The server side has been complete since M5 — Redis live state, sampled
 * history, geofence and deviation detection, stale escalation — but nothing in
 * the app ever called `POST /tracking/ping`. The only thing that had ever
 * reported a position was `backend/src/seed/simulator.js`, so a bus moved on
 * the parent's map in a demo and stood still in real life, while
 * `jobs/gpsWatch.js` escalated every real trip to STALE_ALERT at two minutes
 * and STALE_CRITICAL at five.
 *
 * The cadence pairs with `GPS_PING_INTERVAL_SECONDS` on the server, which the
 * simulator already uses and which `env.js` cross-checks against
 * `GPS_HISTORY_SAMPLE_SECONDS` — the server decides which of these fixes is
 * written to Mongo, so publishing often is cheap and `CLAUDE.md`'s rule about
 * never storing a position per second is upheld where it belongs, in
 * `trackingService`.
 *
 * It takes the fix from the caller rather than opening its own `watchPosition`.
 * The crew screens already hold a `useGeolocation`, and a second watch would
 * mean two GPS subscriptions draining the same battery for the same number.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api/client.js';
import { getDeviceId } from '../modules/crew/device.js';

/** Pairs with `GPS_PING_INTERVAL_SECONDS` (default 5) in the backend env. */
const PING_INTERVAL_MS = 5_000;

/**
 * The browser reports `speed` and `heading` as `null` when it cannot derive
 * them, and as `NaN` on some Android builds when the fix is too weak. The
 * server's schema rejects `NaN`, so a bad reading must become an absent one
 * rather than a failed request that drops the whole position with it.
 */
const finiteOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * `speed` comes out of `useGeolocation` in km/h and the server accepts 0–200.
 * A spurious reading above that is the sensor being wrong, not a speeding bus,
 * and is worth dropping rather than losing the position it arrived with.
 */
const speedOrNull = (kmh) => {
  const value = finiteOrNull(kmh);
  if (value === null || value < 0 || value > 200) return null;
  return value;
};

const headingOrNull = (degrees) => {
  const value = finiteOrNull(degrees);
  if (value === null || value < -360 || value > 360) return null;
  return value;
};

/**
 * An idempotency key for one fix.
 *
 * Derived from the device and the moment the sensor produced the reading, not
 * minted fresh per request — that is the whole point. A retry has to carry the
 * *same* key as the attempt it is retrying, and the only thing that identifies
 * a fix is which phone saw it and when. A random id per POST would satisfy the
 * schema and deduplicate nothing.
 *
 * It is a position, not an attendance event, so this is not queued and resent
 * the way the outbox resends a boarding: the retries it collapses are the ones
 * nobody here asked for — a connection that acknowledges after the handset has
 * given up, a proxy replaying an idle-timed-out POST, a backgrounded tab firing
 * two intervals at once as the browser catches up.
 *
 * The server's `clientEventId` accepts 8–64 URL-safe characters and `deviceId`
 * may be up to 128, so the tail is taken rather than the head: that keeps the
 * timestamp — the part that differs between two fixes from the same phone —
 * intact, and spends whatever room is left on device entropy.
 */
const fixKey = (deviceId, timestamp) =>
  `${deviceId.replace(/[^A-Za-z0-9_-]/g, '')}-${timestamp}`.slice(-64);

/**
 * Keep the screen awake while a trip is running.
 *
 * A browser suspends `watchPosition` when the tab is backgrounded or the phone
 * locks, so a publisher without this stops the moment the caretaker pockets the
 * phone — which is most of the trip. The lock is also re-acquired on
 * `visibilitychange`, because the browser drops it silently whenever the tab
 * goes to the background and does not give it back on return.
 *
 * Unsupported browsers (notably iOS before 16.4) get nothing and carry on: the
 * publisher still works whenever the screen happens to be on, which is strictly
 * better than refusing to run.
 */
function useWakeLock(active) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return undefined;

    let sentinel = null;
    let released = false;

    const acquire = async () => {
      if (released || document.visibilityState !== 'visible') return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
      } catch {
        // Denied, or the battery is too low for the OS to allow it. Not worth
        // telling the crew about: nothing they can do, and the trip goes on.
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };

    acquire();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      released = true;
      document.removeEventListener('visibilitychange', onVisibility);
      sentinel?.release?.().catch(() => {});
    };
  }, [active]);
}

/**
 * @param {object} params
 * @param {string} [params.tripId]   the running trip; publishing is off without one
 * @param {boolean} params.active    whether the trip is actually in transit
 * @param {object} params.position   the result of `useGeolocation`
 */
export function useTrackingPublisher({ tripId, active, position }) {
  const [status, setStatus] = useState({ sent: 0, lastSentAt: null, error: null });

  /*
   * The latest fix is held in a ref, not a dependency. Depending on it would
   * tear down and restart the interval on every GPS update — several times a
   * second — and the publisher would never survive long enough to fire.
   */
  const latest = useRef(position);
  latest.current = position;

  const inFlight = useRef(false);
  const lastPublished = useRef(null);

  /** The trip this phone has already been enrolled for, so it happens once. */
  const enrolledFor = useRef(null);

  /*
   * `authorizeFix` refuses a fix from a device the school has never heard of,
   * and nothing registers the crew's own phone — an administrator would have
   * had to add every handset by hand before any of them could report. So the
   * phone enrols itself against the bus running this trip, once, before its
   * first fix. The server decides the bus from the trip and checks the caller
   * is its crew; all this end sends is which trip and which phone.
   */
  const ensureEnrolled = useCallback(async () => {
    if (enrolledFor.current === tripId) return;

    await api.post('/tracking/device', {
      tripId,
      deviceId: getDeviceId(),
      label: 'Crew phone',
      platform: navigator.userAgent?.slice(0, 60),
    });

    enrolledFor.current = tripId;
  }, [tripId]);

  const publishing = Boolean(active && tripId);

  useWakeLock(publishing);

  const send = useCallback(async () => {
    const fix = latest.current;

    // No fix yet, or the same one we already sent. A bus parked at a stop
    // produces no new timestamps, and re-sending them would only inflate the
    // history sampler's view of how much it knows.
    if (!fix?.coords || inFlight.current) return;
    if (lastPublished.current !== null && fix.timestamp === lastPublished.current) return;

    inFlight.current = true;
    try {
      await ensureEnrolled();

      await api.post('/tracking/ping', {
        tripId,
        deviceId: getDeviceId(),
        clientEventId: fixKey(getDeviceId(), fix.timestamp),
        lat: fix.coords.lat,
        lng: fix.coords.lng,
        speed: speedOrNull(fix.speed),
        heading: headingOrNull(fix.heading),
        accuracy: finiteOrNull(fix.accuracy),
        occurredAt: new Date(fix.timestamp).toISOString(),
      });

      lastPublished.current = fix.timestamp;
      setStatus((s) => ({ sent: s.sent + 1, lastSentAt: Date.now(), error: null }));
    } catch (err) {
      /*
       * A position is only worth the moment it describes, so a failed one is
       * dropped rather than queued — unlike an attendance event, which is a
       * fact about a child and goes to the outbox. The next tick carries a
       * fresher fix, and the server's stale-device watch is what notices if
       * they stop arriving altogether.
       */
      setStatus((s) => ({ ...s, error: err?.message ?? 'Could not report the bus position.' }));

      /*
       * A device the server no longer recognises has to enrol again before the
       * next fix — the bus may have been reassigned mid-trip, or the record
       * cleared. Revocation is the one case this must not retry, and it does
       * not: the server refuses a revoked device at enrolment too, so the retry
       * fails the same way rather than quietly putting a lost phone back on the
       * map.
       */
      if (err?.code === 'DEVICE_NOT_REGISTERED') enrolledFor.current = null;
    } finally {
      inFlight.current = false;
    }
  }, [tripId, ensureEnrolled]);

  useEffect(() => {
    if (!publishing) return undefined;

    // Publish immediately so the map does not wait a whole interval for the
    // bus to appear when a trip starts.
    send();
    const id = setInterval(send, PING_INTERVAL_MS);

    return () => clearInterval(id);
  }, [publishing, send]);

  return {
    ...status,
    publishing,
    /** True once the server has accepted at least one fix for this trip. */
    isReporting: publishing && status.sent > 0 && !status.error,
  };
}

export default useTrackingPublisher;
