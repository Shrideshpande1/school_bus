import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { RouterProvider } from 'react-router-dom';

import { store } from './app/store.js';
import { router } from './router/index.jsx';
import { setAuthFailureHandler } from './api/client.js';
import { CrashBoundary } from './components/layout/CrashBoundary.jsx';
import { sessionExpired, restoreSession, fetchAuthConfig } from './store/authSlice.js';
import { registerServiceWorker } from './utils/serviceWorker.js';
import './styles/index.css';

/**
 * Bridge the API client back into Redux.
 *
 * The client cannot import the store — the store's thunks import the client, and
 * that would be a cycle. So the client exposes a hook and the app fills it in
 * here. When a refresh finally fails, this is what moves the app to the signed-
 * out state instead of leaving it rendering a dashboard it can no longer load.
 */
setAuthFailureHandler((code) => {
  store.dispatch(sessionExpired(code));
});

/**
 * Probe for an existing session before the first render settles.
 *
 * The access token lives in memory, so a page refresh loses it. The refresh
 * cookie survives; exchanging it here is what keeps a reload from signing
 * everyone out. Route guards render a loading state until this resolves.
 */
store.dispatch(restoreSession());
store.dispatch(fetchAuthConfig());

/**
 * Pick the session back up without the user having to.
 *
 * A restore that failed because the server could not be reached leaves the app
 * holding the session rather than discarding it, so there is something to
 * recover. Both of these are the moments when recovery becomes possible: the
 * network returning, and a backgrounded tab coming back to the front — a phone
 * browser often gives the second without the first.
 */
const retryIfUnreachable = () => {
  if (store.getState().auth.status === 'unreachable') {
    store.dispatch(restoreSession());
  }
};

window.addEventListener('online', retryIfUnreachable);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') retryIfUnreachable();
});

/**
 * Install the service worker (`PL-10`), after the page has loaded.
 *
 * Not awaited and not allowed to fail anything: a worker that does not
 * register leaves the app exactly as it was before there was one. Deferring it
 * to `load` keeps it from competing for the connection that decides how long
 * the crew look at a blank screen on a bus with one bar of signal.
 */
window.addEventListener('load', () => {
  void registerServiceWorker();
});

/*
 * The boundary wraps the provider, not the router.
 *
 * Inside the provider it could not catch a crash in the store's own
 * subscription path, and outside `StrictMode` it would miss nothing but would
 * read as if it were optional. Here it catches everything the application
 * renders, which until now unmounted the whole tree to a white screen with
 * no record anywhere (`SA-07`).
 */
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <CrashBoundary>
      <Provider store={store}>
        <RouterProvider router={router} />
      </Provider>
    </CrashBoundary>
  </StrictMode>,
);
