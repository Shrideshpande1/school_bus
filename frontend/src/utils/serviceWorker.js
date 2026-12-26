/**
 * Registering the service worker (`PL-10`).
 *
 * Kept out of `main.jsx` because it is the one piece of app startup that must
 * not run in development. Vite serves `public/` verbatim on the dev server, so
 * a worker registered there would cache the unbundled modules the dev server
 * hands out, and the next `npm run dev` would be served yesterday's code from a
 * cache nobody thought to look in. A registration that only exists in a
 * production build cannot cost anybody that afternoon.
 *
 * Nothing here blocks the first paint. The worker is registered after `load`,
 * so it competes with no part of the app for the connection that decides how
 * long the crew stare at a blank screen on a bus with one bar of signal.
 */

const SW_URL = '/sw.js';

/**
 * Whether this build should have a worker at all.
 *
 * Also false under the browser drivers' preview builds? No — deliberately not.
 * `npm run preview` serves a production build, and the drivers run against it,
 * so the worker they exercise is the worker that ships.
 */
export const serviceWorkerSupported = () =>
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

/**
 * Register, and resolve with the registration once it is usable.
 *
 * Returns `null` rather than throwing when there is no worker to be had — an
 * insecure origin, a browser that does not support one, a registration the
 * browser refused. Every caller treats the PWA as an enhancement, so a failure
 * here must degrade to the app that existed before it, not to an error screen.
 */
export async function registerServiceWorker() {
  if (!import.meta.env.PROD || !serviceWorkerSupported()) return null;

  try {
    const registration = await navigator.serviceWorker.register(SW_URL, { scope: '/' });

    /*
     * `register()` resolves as soon as the registration exists, which on a
     * first visit is before any worker is active. Callers that want to talk to
     * the worker — the push subscription, for one — need one that is actually
     * running, and `navigator.serviceWorker.ready` is the only thing that
     * promises that.
     */
    await navigator.serviceWorker.ready;
    return registration;
  } catch {
    return null;
  }
}

/**
 * The active registration, if there is one, without registering a new one.
 *
 * Used by anything that wants to *use* the worker rather than install it, so
 * that a caller on a dev build or an unsupported browser gets `null` instead of
 * hanging on `serviceWorker.ready`, which never resolves when nothing is ever
 * going to be registered.
 */
export async function activeRegistration() {
  if (!serviceWorkerSupported()) return null;
  try {
    return (await navigator.serviceWorker.getRegistration('/')) ?? null;
  } catch {
    return null;
  }
}

export default registerServiceWorker;
