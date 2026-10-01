/**
 * Transient UI state shared across routes: the mobile navigation drawer and the
 * toast queue. Anything a single screen owns stays in that screen's component.
 */
import { createSlice, nanoid } from '@reduxjs/toolkit';

const uiSlice = createSlice({
  name: 'ui',
  initialState: {
    sidebarOpen: false,
    toasts: [],
  },
  reducers: {
    toggleSidebar(state, action) {
      state.sidebarOpen = action.payload ?? !state.sidebarOpen;
    },
    /**
     * `prepare` generates the id, so callers dispatch
     * `addToast({ message, variant })` without inventing one — and without
     * making the reducer impure by calling nanoid() inside it.
     */
    addToast: {
      reducer(state, action) {
        state.toasts.push(action.payload);
      },
      prepare({ message, variant = 'info', timeoutMs = 5000 }) {
        return { payload: { id: nanoid(), message, variant, timeoutMs } };
      },
    },
    dismissToast(state, action) {
      state.toasts = state.toasts.filter((t) => t.id !== action.payload);
    },
  },
});

export const { toggleSidebar, addToast, dismissToast } = uiSlice.actions;

export const selectSidebarOpen = (state) => state.ui.sidebarOpen;
export const selectToasts = (state) => state.ui.toasts;

export default uiSlice.reducer;
