/**
 * Authentication state.
 *
 * Holds the signed-in user, their effective permissions and the session status.
 * The access token is deliberately *not* here: Redux state is inspectable from
 * the console and serialisable into dev tools, and this token can see children's
 * live locations. It lives in a module variable in `api/client.js`.
 *
 * Permissions are mirrored here only so the UI can decide what to render. The
 * server never trusts them back — hiding a button is not authorization (ADR-009).
 */
import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import {
  api,
  setAccessToken,
  clearAccessToken,
  setActiveSchoolId,
  getActiveSchoolId,
  refreshAccessToken,
  unwrap,
  normalizeError,
} from '../api/client.js';

const initialState = {
  user: null,
  permissions: [],
  tenant: null,
  /** 'unknown' until the first session probe resolves — see `restoreSession`. */
  status: 'unknown',
  error: null,
  /** Server-reported auth capabilities, e.g. whether to show the Google button. */
  config: { googleEnabled: false, googleClientId: null, passwordMinLength: 12 },
};

/** Backoff between session-restore attempts when the server cannot be reached. */
const RESTORE_RETRY_DELAYS = [400, 1200, 3000];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------------- */
/* Thunks                                                                     */
/* -------------------------------------------------------------------------- */

export const fetchAuthConfig = createAsyncThunk('auth/config', async (_arg, { rejectWithValue }) => {
  try {
    return unwrap(await api.get('/auth/config'));
  } catch (err) {
    // The login screen must still render if this fails; fall back to defaults.
    return rejectWithValue(normalizeError(err));
  }
});

/**
 * Restore a session on page load.
 *
 * The access token is in memory, so a refresh of the browser loses it. The
 * refresh cookie survives, so we exchange it for a new access token before
 * deciding whether to show the login screen. Without this, every reload would
 * sign the user out.
 *
 * This goes through `refreshAccessToken` rather than posting to `/auth/refresh`
 * itself. Posting directly stepped around the single-flight guard, so a reload
 * that also triggered a 401 somewhere sent two exchanges of the same cookie —
 * and the second looked exactly like a replayed token to the server.
 */
export const restoreSession = createAsyncThunk('auth/restore', async (_arg, { rejectWithValue }) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await refreshAccessToken();

      const me = unwrap(await api.get('/auth/me'));
      return { user: me.user, permissions: me.permissions, tenant: me.tenant };
    } catch (err) {
      const error = normalizeError(err);

      /*
       * `status: 0` means no answer came back at all — the laptop woke before
       * its network did, the API is restarting, the tunnel dropped. That says
       * nothing about whether the session is valid, so it must not be read as
       * "signed out": doing so is what sent people to the login screen after
       * leaving the tab and coming back.
       */
      if (error.status === 0 && attempt < RESTORE_RETRY_DELAYS.length) {
        await delay(RESTORE_RETRY_DELAYS[attempt]);
        continue;
      }

      if (error.status === 0) {
        // Still unreachable. Keep the session and say so, rather than
        // discarding it — `unreachable` renders a retry, not a login form.
        return rejectWithValue({ ...error, transient: true });
      }

      clearAccessToken();
      // Not an error worth showing: "no session" is the normal first-visit case.
      return rejectWithValue(error);
    }
  }
});

export const login = createAsyncThunk('auth/login', async (credentials, { rejectWithValue }) => {
  try {
    const data = unwrap(await api.post('/auth/login', credentials));
    setAccessToken(data.accessToken);

    const me = unwrap(await api.get('/auth/me'));
    return { user: me.user, permissions: me.permissions, tenant: me.tenant };
  } catch (err) {
    return rejectWithValue(normalizeError(err));
  }
});

export const loginWithGoogle = createAsyncThunk(
  'auth/google',
  async (payload, { rejectWithValue }) => {
    try {
      const data = unwrap(await api.post('/auth/google', payload));
      setAccessToken(data.accessToken);

      const me = unwrap(await api.get('/auth/me'));
      return { user: me.user, permissions: me.permissions, tenant: me.tenant };
    } catch (err) {
      return rejectWithValue(normalizeError(err));
    }
  },
);

export const logout = createAsyncThunk('auth/logout', async (_arg, { getState }) => {
  /*
   * Send whatever the crew queued but never got out, while this token is still
   * good. After sign-out those events belong to nobody the device can speak
   * for: the next person's token must not be used for them, because the server
   * records the actor on a child's boarding and that record is permanent.
   *
   * Loaded on demand — a parent or an administrator signing out has no outbox
   * and should not be made to load IndexedDB code to find that out.
   */
  const userId = selectUser(getState())?.id ?? null;
  if (userId) {
    try {
      const { flushBeforeSignOut } = await import('../modules/crew/sync.js');
      await flushBeforeSignOut(userId);
    } catch {
      // Never let a stuck queue hold somebody on a signed-in screen.
    }
  }

  try {
    await api.post('/auth/logout', {});
  } catch {
    // Signing out locally must succeed even if the server call does not.
  }
  clearAccessToken();
  // The next person to sign in on this machine must not inherit a tenant.
  setActiveSchoolId(null);
});

/**
 * Enter a school as a system admin, or leave it.
 *
 * Changing tenant changes what every open screen is looking at, so this
 * re-reads `/auth/me` rather than guessing: the server is the thing that
 * decides which school the header resolved to, and it is also where the access
 * is audited. Passing `null` returns the operator to the platform plane.
 */
export const selectActiveSchool = createAsyncThunk(
  'auth/selectSchool',
  async (schoolId, { rejectWithValue }) => {
    const previous = getActiveSchoolId();
    setActiveSchoolId(schoolId);

    try {
      const me = unwrap(await api.get('/auth/me'));
      return { user: me.user, permissions: me.permissions, tenant: me.tenant };
    } catch (err) {
      // A school that no longer exists would otherwise leave every subsequent
      // request sending a header the server refuses.
      setActiveSchoolId(previous);
      return rejectWithValue(normalizeError(err));
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Slice                                                                      */
/* -------------------------------------------------------------------------- */

const authenticated = (state, { payload }) => {
  state.user = payload.user;
  state.permissions = payload.permissions ?? [];
  state.tenant = payload.tenant ?? null;
  state.status = 'authenticated';
  state.error = null;
};

const unauthenticated = (state) => {
  state.user = null;
  state.permissions = [];
  state.tenant = null;
  state.status = 'unauthenticated';
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    /** Called by the API client when a refresh fails mid-session. */
    sessionExpired(state, action) {
      unauthenticated(state);
      state.error =
        action.payload === 'SESSION_REVOKED'
          ? { code: action.payload, message: 'Your session was ended. Please sign in again.' }
          : null;
    },
    clearError(state) {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchAuthConfig.fulfilled, (state, { payload }) => {
        state.config = { ...state.config, ...payload };
      })

      .addCase(restoreSession.pending, (state) => {
        state.status = 'restoring';
      })
      .addCase(restoreSession.fulfilled, authenticated)
      .addCase(restoreSession.rejected, (state, { payload }) => {
        if (payload?.transient) {
          // The session may well be fine; we simply could not ask. Hold it.
          state.status = 'unreachable';
          state.error = payload;
          return;
        }
        unauthenticated(state);
      })

      .addCase(login.pending, (state) => {
        state.status = 'signing-in';
        state.error = null;
      })
      .addCase(login.fulfilled, authenticated)
      .addCase(login.rejected, (state, { payload }) => {
        unauthenticated(state);
        state.error = payload ?? { message: 'Sign-in failed.' };
      })

      .addCase(loginWithGoogle.pending, (state) => {
        state.status = 'signing-in';
        state.error = null;
      })
      .addCase(loginWithGoogle.fulfilled, authenticated)
      .addCase(loginWithGoogle.rejected, (state, { payload }) => {
        unauthenticated(state);
        state.error = payload ?? { message: 'Google sign-in failed.' };
      })

      .addCase(logout.fulfilled, (state) => {
        unauthenticated(state);
        state.error = null;
      })

      .addCase(selectActiveSchool.fulfilled, (state, { payload }) => {
        state.user = payload.user;
        state.permissions = payload.permissions ?? [];
        state.tenant = payload.tenant ?? null;
      })
      .addCase(selectActiveSchool.rejected, (state, { payload }) => {
        state.error = payload ?? { message: 'That school could not be opened.' };
      });
  },
});

export const { sessionExpired, clearError } = authSlice.actions;

/* Selectors ----------------------------------------------------------------- */

export const selectUser = (state) => state.auth.user;
/** The school the next request will act in. Null for an operator on the platform plane. */
export const selectTenant = (state) => state.auth.tenant;
export const selectAuthStatus = (state) => state.auth.status;
export const selectAuthError = (state) => state.auth.error;
export const selectAuthConfig = (state) => state.auth.config;
export const selectPermissions = (state) => state.auth.permissions;
export const selectIsAuthenticated = (state) => state.auth.status === 'authenticated';
/** The server could not be reached to settle the question. Not the same as signed out. */
export const selectIsUnreachable = (state) => state.auth.status === 'unreachable';
/** True while the first session probe is still running — render a splash, not a login form. */
export const selectIsResolvingSession = (state) =>
  state.auth.status === 'unknown' || state.auth.status === 'restoring';

export default authSlice.reducer;
