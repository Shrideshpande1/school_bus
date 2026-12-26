import { useEffect, useState } from 'react';
import { Download, Share } from 'lucide-react';

import { Alert, Button } from '../ui/index.js';

/**
 * Ask the crew to install the app (`PL-10`).
 *
 * This is the user-facing half of the service worker, and on iOS it is the
 * whole of it. A bus reports its position from `useTrackingPublisher`, which
 * depends on `watchPosition` and a screen wake lock — both of which belong to
 * the page, and both of which stop when the browser suspends it. iOS suspends a
 * Safari tab within seconds of the phone locking, and a caretaker's phone
 * spends most of a trip locked in a pocket. A home-screen app is suspended far
 * less aggressively, so installing is not a convenience: it is the difference
 * between the parents' map following the bus and freezing with children aboard
 * (`CA-09`).
 *
 * Two browsers, two entirely different mechanisms:
 *
 *   - Chrome and Edge fire `beforeinstallprompt`, which can be held and
 *     replayed later from a real click. That is the whole reason this component
 *     captures the event instead of rendering a button that calls nothing: the
 *     browser will only honour `prompt()` inside a user gesture.
 *   - iOS Safari fires nothing and exposes no API at all. The only route is
 *     Share → Add to Home Screen, so the prompt has to *say* that. Telling an
 *     Android user to use the share sheet, or an iPhone user to press a button
 *     that cannot exist, is worse than saying nothing — so the two are
 *     detected apart rather than merged into one vague sentence.
 *
 * Dismissal is remembered, because a banner that returns every morning is a
 * banner the crew learn to tap past without reading.
 */
const DISMISSED_KEY = 'schoolbus.installPrompt.dismissed';

/** Already installed: the app is running from the home screen or a shortcut. */
const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

/**
 * iOS, including an iPad reporting itself as a Mac.
 *
 * iPadOS 13 and later send a desktop Safari user agent, so the platform test
 * alone says "Mac" for a tablet that behaves in every relevant way like an
 * iPhone — the touch-point check is what tells those apart.
 */
const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const readDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    // Private mode denies storage. Showing the prompt is the safe failure.
    return false;
  }
};

export function InstallPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [installed, setInstalled] = useState(() => isStandalone());

  useEffect(() => {
    /*
     * `preventDefault` stops Chrome showing its own mini-infobar, which on a
     * crew screen would overlap the bottom navigation and the SOS button.
     */
    const onBeforeInstall = (event) => {
      event.preventDefault();
      setDeferred(event);
    };

    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Then it comes back next time, which is the harmless direction to fail.
    }
  };

  const install = async () => {
    if (!deferred) return;
    // One shot: the captured event cannot be prompted twice.
    setDeferred(null);
    try {
      await deferred.prompt();
    } catch {
      // Dismissed, or already handled. `appinstalled` reports the other way.
    }
  };

  if (installed || dismissed) return null;

  const iosInstructions = !deferred && isIos();

  // Nothing to offer: a desktop browser, or one that has already decided the
  // app does not qualify. Silence is correct — there is no action to suggest.
  if (!deferred && !iosInstructions) return null;

  return (
    <Alert
      variant="info"
      title="Add this to your home screen"
      action={
        <button type="button" onClick={dismiss} className="text-xs underline">
          Not now
        </button>
      }
    >
      <p>
        The school only sees where the bus is while this app is awake. Opening it from the home
        screen keeps it reporting when the phone is in your pocket.
      </p>

      {deferred ? (
        <Button size="crew" icon={Download} className="mt-3" onClick={install}>
          Install
        </Button>
      ) : (
        <p className="mt-2 flex items-center gap-1.5 font-medium">
          <Share className="size-4 shrink-0" aria-hidden="true" />
          Tap Share, then &ldquo;Add to Home Screen&rdquo;.
        </p>
      )}
    </Alert>
  );
}

export default InstallPrompt;
