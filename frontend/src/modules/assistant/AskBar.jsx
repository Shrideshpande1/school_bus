/**
 * The way in to the assistant (`M23`).
 *
 * Two exports, because the shell needs three buttons and exactly one panel.
 *
 *   `AskProvider`  owns the open state, the single Ctrl-K listener and the
 *                  single `AskPanel`. Mounted once, in the layout.
 *   `AskBar`       a button that asks the provider to open. Mounted wherever
 *                  it is worth offering.
 *
 * Splitting them is not tidiness. The first version put the state and the
 * shortcut inside the button, and the shell mounts that button three times —
 * the rail, the small-screen header, and a hidden one for the narrow rail.
 * Each registered its own `keydown`, so Ctrl-K opened three stacked dialogs
 * and Escape closed one of them. A shortcut has to be registered once, and the
 * only place that can be true is above all the buttons.
 *
 * Mounted in the shell rather than on a screen so the answer to "where is it"
 * is "everywhere": this repository's recorded failure mode is a working API
 * with nothing calling it.
 *
 * Renders nothing without `assistant.use`. That is a usability decision and
 * never a security one — the server checks the same permission on every
 * request (ADR-009).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import clsx from 'clsx';

import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { AskPanel } from './AskPanel.jsx';

/** `null` where there is no provider, which is how `AskBar` knows to render nothing. */
const AskContext = createContext(null);

export function AskProvider({ children }) {
  const { can } = usePermission();
  const allowed = can(P.ASSISTANT_USE);
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!allowed) return undefined;

    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key?.toLowerCase() === 'k') {
        /*
         * Ctrl-K is the browser's own search shortcut in some builds, so the
         * default has to go — otherwise the panel opens behind an address bar
         * that has taken the focus and the first keystroke lands there.
         */
        e.preventDefault();
        setOpen((v) => !v);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [allowed]);

  const value = useMemo(
    () => ({ allowed, open: () => setOpen(true) }),
    [allowed],
  );

  return (
    <AskContext.Provider value={value}>
      {children}
      {allowed && <AskPanel open={open} onClose={close} />}
    </AskContext.Provider>
  );
}

export function AskBar({ className, variant = 'icon' }) {
  const ctx = useContext(AskContext);
  if (!ctx?.allowed) return null;

  if (variant === 'wide') {
    return (
      <button
        type="button"
        onClick={ctx.open}
        className={clsx(
          'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-shell-muted hover:bg-shell-hover hover:text-shell-fg',
          className,
        )}
      >
        <Sparkles className="size-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate">Ask about your school</span>
        <kbd className="rounded border border-shell-line px-1 py-px text-[10px]">Ctrl K</kbd>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={ctx.open}
      aria-label="Ask about your school"
      title="Ask about your school (Ctrl K)"
      className={clsx(
        'rounded p-1.5 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700',
        className,
      )}
    >
      <Sparkles className="size-4" aria-hidden="true" />
    </button>
  );
}

export default AskBar;
