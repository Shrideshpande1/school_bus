/**
 * The assistant's panel (`M23`).
 *
 * A dialog over the page rather than a screen of its own, because a question
 * is asked *while* doing something else — the fleet table stays behind it and
 * is still there when the panel closes. A route would mean navigating away
 * from the work to ask about it.
 *
 * Every answer carries the links the server found. That is the honest response
 * to a generated sentence: the record is one click away, and the record is the
 * truth.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, CornerDownLeft, X, Sparkles, AlertTriangle } from 'lucide-react';

import { Button } from '../../components/ui/index.js';
import { useAsk } from './useAsk.js';

/** A single exchange. */
function Turn({ turn }) {
  if (turn.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-lg rounded-br-sm bg-brand-500 px-3 py-2 text-sm text-white">
          {turn.text}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        className={
          turn.failed
            ? 'rounded-lg rounded-bl-sm bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200'
            : 'rounded-lg rounded-bl-sm bg-gray-100 px-3 py-2 text-sm text-gray-900 dark:bg-gray-700 dark:text-gray-100'
        }
      >
        {turn.answer}
      </div>

      {turn.links?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {turn.links.map((l) => (
            <Link
              key={`${l.label}-${l.to}`}
              to={l.to}
              className="rounded-full border border-gray-300 px-2.5 py-1 text-xs text-gray-700 hover:border-brand-500 hover:text-brand-600 dark:border-gray-600 dark:text-gray-300 dark:hover:text-brand-400"
            >
              {l.label}
            </Link>
          ))}
        </div>
      )}

      {/*
        Said plainly, not hidden. A user whose phrasing suddenly matters
        deserves to know why, rather than concluding the feature is broken.
      */}
      {turn.degraded && (
        <p className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
          Answered without the language model. Naming a bus, student or route directly works best.
        </p>
      )}
    </div>
  );
}

export function AskPanel({ open, onClose }) {
  const { turns, pending, status, ask, reset } = useAsk();
  const [draft, setDraft] = useState('');
  const inputRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [turns, pending]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = (e) => {
    e?.preventDefault();
    if (!draft.trim() || pending) return;
    ask(draft);
    setDraft('');
  };

  const suggestions = status?.suggestions ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-6">
      <button
        type="button"
        aria-label="Close the assistant"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ask about your school"
        className="relative z-10 flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg bg-white shadow-xl dark:bg-gray-800"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-3 py-2 dark:border-gray-700">
          <Sparkles className="size-4 text-brand-500" aria-hidden="true" />
          <h2 className="flex-1 text-sm font-semibold text-gray-900 dark:text-gray-100">
            Ask about your school
          </h2>
          {turns.length > 0 && (
            <Button size="sm" variant="ghost" onClick={reset}>
              Clear
            </Button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
          {turns.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Ask about students, buses, drivers, routes, trips, attendance or safety. Answers
                come from your own school’s records.
              </p>
              {suggestions.length > 0 && (
                <ul className="space-y-1">
                  {suggestions.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        onClick={() => ask(s)}
                        className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-left text-sm text-gray-700 hover:border-brand-500 hover:text-brand-600 dark:border-gray-700 dark:text-gray-300"
                      >
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {status && status.modelEnabled === false && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  No language model is configured on this deployment, so questions have to be
                  phrased close to the examples above.
                </p>
              )}
            </div>
          )}

          {turns.map((t, i) => (
            <Turn key={`${t.role}-${i}`} turn={t} />
          ))}

          {pending && (
            <p className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Looking…
            </p>
          )}

          <div ref={endRef} />
        </div>

        <form
          onSubmit={submit}
          className="flex shrink-0 items-center gap-2 border-t border-gray-200 px-3 py-2 dark:border-gray-700"
        >
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={500}
            placeholder="Who drives bus 7?"
            aria-label="Your question"
            className="min-w-0 flex-1 rounded border border-gray-300 px-2.5 py-1.5 text-sm outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          />
          <Button type="submit" size="sm" disabled={!draft.trim() || pending}>
            <CornerDownLeft className="size-4" aria-hidden="true" />
            <span className="sr-only">Ask</span>
          </Button>
        </form>
      </div>
    </div>
  );
}

export default AskPanel;
