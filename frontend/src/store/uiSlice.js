/**
 * Transient UI state shared across routes: the mobile navigation drawer and the
 * toast queue. Anything a single screen owns stays in that screen's component.
 */
import { createSlice, nanoid } from '@reduxjs/toolkit';

/**
 * Whether the rail is collapsed to icons, remembered across visits.
 *
 * A preference, not transient state: somebody who narrows the rail to get the
 * width back wants it narrow tomorrow too. Read defensively because storage
 * throws in a private window on some browsers, and a shell that cannot render
 * because of a preference is worse than a shell that forgets one.
 */
const RAIL_KEY = 'sb.rail.collapsed';

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    return false;
  }
};

const writeCollapsed = (value) => {
  try {
    window.localStorage.setItem(RAIL_KEY, value ? '1' : '0');
  } catch {
    // A preference that cannot be saved is still a preference for this visit.
  }
  return value;
};

const uiSlice = createSlice({
  name: 'ui',
  initialState: {
    sidebarOpen: false,
    /** Wide screens only. The drawer below `lg` is `sidebarOpen` above. */
    sidebarCollapsed: readCollapsed(),
    toasts: [],
  },
  reducers: {
    toggleSidebar(state, action) {
      state.sidebarOpen = action.payload ?? !state.sidebarOpen;
    },
    toggleSidebarCollapsed(state, action) {
      state.sidebarCollapsed = writeCollapsed(action.payload ?? !state.sidebarCollapsed);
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

export const { toggleSidebar, toggleSidebarCollapsed, addToast, dismissToast } = uiSlice.actions;

export const selectSidebarOpen = (state) => state.ui.sidebarOpen;
export const selectSidebarCollapsed = (state) => state.ui.sidebarCollapsed;
export const selectToasts = (state) => state.ui.toasts;

export default uiSlice.reducer;
