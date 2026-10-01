import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { RouterProvider } from 'react-router-dom';

import { store } from './app/store.js';
import { router } from './router/index.jsx';
import { setAuthFailureHandler } from './api/client.js';
import { sessionExpired, restoreSession, fetchAuthConfig } from './store/authSlice.js';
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

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  </StrictMode>,
);
