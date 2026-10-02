import { useCallback, useEffect, useState } from 'react';

/**
 * Light or dark, toggled on `<html>`.
 *
 * Class-based rather than `prefers-color-scheme`, following the reference's
 * `UI_GUIDELINES.md` §12. The OS preference is only the starting point: a
 * caretaker on a 06:30 winter run and a parent checking at 22:00 are both in
 * the dark, and both may want the opposite of whatever their phone decided.
 *
 * The chosen value is written to `localStorage` under a key the app already
 * namespaces, and applied by a blocking script in `index.html` before the first
 * paint — without that, every dark-mode load flashes white while React boots.
 */
const STORAGE_KEY = 'schoolbus.theme';

const prefersDark = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;

/** The theme to start on. Exported so the pre-paint script can share the rule. */
export function resolveInitialTheme() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Private browsing and some embedded webviews throw on access.
  }
  return prefersDark() ? 'dark' : 'light';
}

export function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  // Tells the browser which scrollbar and form-control palette to render, so
  // native chrome does not stay light on a dark page.
  document.documentElement.style.colorScheme = theme;
}

export function useTheme() {
  const [theme, setTheme] = useState(resolveInitialTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Not fatal: the theme still holds for this page's lifetime.
    }
  }, [theme]);

  /**
   * Follow the OS only while the user has made no choice of their own. Once
   * they have, a system change must not override it — that is the difference
   * between a preference and a default.
   */
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;

    const onChange = (event) => {
      try {
        if (localStorage.getItem(STORAGE_KEY)) return;
      } catch {
        return;
      }
      setTheme(event.matches ? 'dark' : 'light');
    };

    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const toggle = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);

  return { theme, setTheme, toggle, isDark: theme === 'dark' };
}

export default useTheme;
