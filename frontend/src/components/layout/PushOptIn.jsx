import { useCallback, useEffect, useState } from 'react';
import { BellRing, BellOff } from 'lucide-react';
import { useDispatch } from 'react-redux';

import { Alert, Button } from '../ui/index.js';
import { addToast } from '../../store/uiSlice.js';
import {
  disablePush,
  enablePush,
  pushPermission,
  pushSupported,
  syncPushSubscription,
} from '../../utils/push.js';
import { getDeviceId } from '../../modules/crew/device.js';

/**
 * Turn lock-screen notifications on (`PL-11`, `PA-07`).
 *
 * Lives on the notification centre, which is the one screen every role reaches
 * from the bell, and which is where somebody already is when the thought "I
 * should be told about this without opening the app" occurs to them. That
 * placement is the point: the permission prompt arrives attached to a sentence
 * explaining what it is for, instead of on load, where it is reflexively
 * denied — and a denial is close to permanent, because no browser asks twice.
 *
 * Renders nothing at all when there is nothing to offer: a browser without the
 * Push API, a deployment with no VAPID keys, a development build with no
 * service worker. A dead switch is worse than an absent one.
 *
 * On a browser where permission was already granted this still runs the
 * reconcile, because the three pieces — permission, subscription, server row —
 * expire independently and nothing tells the others. See `utils/push.js`.
 */
export function PushOptIn() {
  const dispatch = useDispatch();
  const [state, setState] = useState('checking');
  const [busy, setBusy] = useState(false);

  const reconcile = useCallback(async () => {
    const result = await syncPushSubscription({ deviceId: getDeviceId() });
    setState(result);
  }, []);

  useEffect(() => {
    if (!pushSupported()) {
      setState('unsupported');
      return;
    }
    void reconcile();
  }, [reconcile]);

  /*
   * The worker reports a subscription the browser rotated or revoked
   * (`pushsubscriptionchange`). It cannot renew it itself — the access token
   * lives in memory in this page — so it asks whichever tab is open to do it.
   */
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;

    const onMessage = (event) => {
      if (event.data?.type === 'push-subscription-lost') void reconcile();
    };

    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [reconcile]);

  const turnOn = async () => {
    setBusy(true);
    try {
      const result = await enablePush({ deviceId: getDeviceId() });
      setState(result);

      if (result === 'granted') {
        dispatch(addToast({ message: 'Notifications are on for this device.', variant: 'success' }));
      } else if (result === 'denied') {
        dispatch(
          addToast({
            message: 'Your browser blocked notifications. Allow them in its site settings.',
            variant: 'error',
          }),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      const done = await disablePush();
      if (done) {
        setState('default');
        dispatch(addToast({ message: 'Notifications are off for this device.', variant: 'success' }));
      } else {
        dispatch(
          addToast({ message: 'Could not turn notifications off. Try again.', variant: 'error' }),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  // Nothing offerable, or nothing to say yet.
  if (state === 'checking' || state === 'unsupported' || state === 'unavailable') return null;

  /*
   * A denial cannot be undone from here — the browser will not re-prompt, and
   * `requestPermission` resolves 'denied' immediately without showing anything.
   * So this says where the setting is instead of offering a button that would
   * appear to do nothing.
   */
  if (state === 'denied' || pushPermission() === 'denied') {
    return (
      <Alert variant="warning" title="Notifications are blocked">
        This browser is blocking notifications for this site, so alerts will only appear here
        while the app is open. Allow them in the browser&apos;s site settings to change that.
      </Alert>
    );
  }

  if (state === 'granted') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-gray-200 dark:bg-gray-800 dark:ring-gray-700">
        <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <BellRing className="size-4 text-status-ok" aria-hidden="true" />
          Notifications are on for this device.
        </p>
        <Button variant="ghost" size="sm" icon={BellOff} loading={busy} onClick={turnOff}>
          Turn off
        </Button>
      </div>
    );
  }

  return (
    <Alert variant="info" title="Get these on your phone">
      <p>
        Boardings, delays and safety alerts can reach you on your lock screen, so you do not have
        to keep the app open to find out.
      </p>
      <Button size="sm" icon={BellRing} className="mt-3" loading={busy} onClick={turnOn}>
        Turn on notifications
      </Button>
    </Alert>
  );
}

export default PushOptIn;
