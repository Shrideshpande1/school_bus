/**
 * Redux store.
 *
 * Deliberately small. Redux holds what several routes genuinely share — the
 * session, the toast queue, and later the live tracking feed. Server data that
 * one screen reads stays in that screen.
 */
import { configureStore } from '@reduxjs/toolkit';
import authReducer from '../store/authSlice.js';
import uiReducer from '../store/uiSlice.js';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    ui: uiReducer,
  },
  devTools: import.meta.env.DEV,
});

export default store;
