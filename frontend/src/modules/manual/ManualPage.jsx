import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowRight, ChevronDown, Printer } from 'lucide-react';

import { MANUAL } from './manualContent.js';
import { FlowChart } from './FlowChart.jsx';
import { SetupJourney } from './SetupJourney.jsx';
import {
  Button,
  Card,
  CardBody,
  EmptyState,
  Input,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * The manual.
 *
 * Ten questions, in the words somebody would actually ask them, each with the
 * steps, the screens they live on, a flowchart, and the refusals that are
 * easiest to misread. It exists because the order a day has to be assembled in
 * was written down only in the repository, where nobody signed into the
 * product can read it.
 *
 * Three decisions worth keeping:
 *
 *   **Printing opens every question first, in JavaScript.** The obvious way is
 *   a stylesheet rule that reveals the closed sections, and it cannot work:
 *   Tailwind's preflight hides `[hidden]` with `!important` from `@layer base`,
 *   and important declarations in the first layer beat every later rule,
 *   `!important` or not. So the `beforeprint` event opens them instead, which
 *   also covers the reader who presses Ctrl+P rather than the button.
 *
 *   **The id of each entry is its anchor.** `/manual#create-a-trip` opens that
 *   one and scrolls to it, so a screen that has somebody stuck — the readiness
 *   panel on Trips — can link straight at the answer rather than at the top of
 *   a long page.
 *
 *   **Nothing here calls the API.** It is the one screen in the product that
 *   cannot fail, which is the right property for the screen people open when
 *   something else already has.
 */

/** Everything an entry can be searched by, flattened once. */
const haystack = (entry) =>
  [
    entry.question,
    entry.summary,
    ...entry.answer,
    ...entry.steps.map((s) => s.text),
    ...(entry.gotchas ?? []).flatMap((g) => [g.title, g.body]),
    ...(entry.flow?.nodes ?? []).map((n) => `${n.label} ${n.detail ?? ''}`),
    ...(entry.journey?.stages ?? []).flatMap((stage) => [
      stage.title,
      stage.short,
      stage.why,
      stage.done,
      stage.skip ?? '',
      ...stage.steps.map((s) => `${s.label} ${s.detail ?? ''}`),
      ...stage.rules.map((r) => r.text ?? `${r.q} ${r.a}`),
    ]),
  ]
    .join(' ')
    .toLowerCase();

export function ManualPage() {
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const headings = useRef({});

  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allOpen = open.size === MANUAL.length;
  const openEverything = () => setOpen(new Set(MANUAL.map((entry) => entry.id)));

  /*
   * Ctrl+P, or the browser's own print menu. Without this, whatever the reader
   * happened to leave closed is simply missing from the paper, which is the
   * worst possible way to find out.
   */
  useEffect(() => {
    const onBeforePrint = () => openEverything();
    window.addEventListener('beforeprint', onBeforePrint);
    return () => window.removeEventListener('beforeprint', onBeforePrint);
  }, []);

  /*
   * `/manual#create-a-trip`, and the same hash arriving while the page is
   * already mounted. Opening the entry has to happen before the scroll, so the
   * browser has something the right height to scroll to.
   */
  useEffect(() => {
    const id = location.hash.replace('#', '');
    if (!id || !MANUAL.some((entry) => entry.id === id)) return;

    setOpen((current) => new Set(current).add(id));
    // After the open has painted; `smooth` is already honoured globally and
    // reduced-motion turns it off in the stylesheet.
    const timer = setTimeout(() => {
      headings.current[id]?.scrollIntoView({ block: 'start' });
    }, 0);
    return () => clearTimeout(timer);
  }, [location.hash]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return MANUAL;
    return MANUAL.filter((entry) => haystack(entry).includes(needle));
  }, [query]);

  return (
    <div className="manual space-y-4">
      <PageHeader
        title="Manual"
        description="Ten questions that cover getting a school set up and a day on the road."
        action={
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => (allOpen ? setOpen(new Set()) : openEverything())}
            >
              {allOpen ? 'Collapse all' : 'Open all'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={Printer}
              className="manual-hide-print"
              onClick={() => {
                // Opened here as well as on `beforeprint`, because Safari does
                // not fire that event at all.
                openEverything();
                setTimeout(() => window.print(), 0);
              }}
            >
              Print
            </Button>
          </div>
        }
      />

      <Input
        label="Search the manual"
        placeholder="trip, driver, stop, breakdown…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        wrapperClassName="manual-hide-print"
      />

      {results.length === 0 ? (
        <EmptyState
          title="Nothing matches that"
          description="Try a word that would appear in the question — bus, route, driver, trip, parent."
        />
      ) : (
        <ol className="space-y-3">
          {results.map((entry) => {
            const number = MANUAL.indexOf(entry) + 1;
            const isOpen = open.has(entry.id);

            return (
              <li
                key={entry.id}
                id={entry.id}
                ref={(node) => {
                  headings.current[entry.id] = node;
                }}
              >
                <Card className="scroll-mt-4">
                  <h2>
                    <button
                      type="button"
                      onClick={() => toggle(entry.id)}
                      aria-expanded={isOpen}
                      aria-controls={`manual-${entry.id}`}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
                    >
                      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-sm bg-brand-100 text-xs font-bold text-brand-800 dark:bg-brand-900/60 dark:text-brand-200">
                        {number}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">
                          {entry.question}
                        </span>
                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                          {entry.summary}
                        </span>
                      </span>

                      <ChevronDown
                        className={clsx(
                          'mt-0.5 size-4 shrink-0 text-gray-400 transition-transform manual-hide-print',
                          isOpen && 'rotate-180',
                        )}
                        aria-hidden="true"
                      />
                    </button>
                  </h2>

                  {/*
                    Always rendered, and closed with `hidden` rather than
                    unmounted, so the DOM does not churn as somebody opens and
                    shuts ten sections. What puts all ten on paper is the
                    `beforeprint` handler above, not this.
                  */}
                  <CardBody id={`manual-${entry.id}`} hidden={!isOpen} className="manual-body">
                    {/*
                      Two shapes, because the two kinds of answer are read
                      differently. A flowchart is a column and sits beside the
                      prose. A journey is walked left to right, needs the full
                      width, and comes straight after the overview it expands —
                      with the refusals left at the foot, where somebody who
                      has already walked it will look.
                    */}
                    {entry.journey ? (
                      <div className="space-y-5">
                        <Prose answer={entry.answer} />
                        <Steps steps={entry.steps} title="The whole order, at a glance" />
                        <SetupJourney journey={entry.journey} />
                        <Gotchas gotchas={entry.gotchas} />
                      </div>
                    ) : (
                      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
                        <div className="space-y-4">
                          <Prose answer={entry.answer} />
                          <Steps steps={entry.steps} />
                          <Gotchas gotchas={entry.gotchas} />
                        </div>

                        <FlowChart flow={entry.flow} />
                      </div>
                    )}
                  </CardBody>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      <p className="manual-hide-print text-xs text-gray-500 dark:text-gray-400">
        Something here no longer matches the product? That is a bug in the manual — say so, and it
        gets fixed here rather than explained away.
      </p>
    </div>
  );
}

/** The written answer. Wrapped, so its own spacing does not follow the layout. */
function Prose({ answer }) {
  return (
    <div className="space-y-3">
      {answer.map((paragraph) => (
        <p
          key={paragraph.slice(0, 32)}
          className="text-sm leading-relaxed text-gray-700 dark:text-gray-300"
        >
          {emphasise(paragraph)}
        </p>
      ))}
    </div>
  );
}

/** The numbered clicks, each linking into the screen it happens on. */
function Steps({ steps, title = 'Step by step' }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {title}
      </h3>
      <ol className="space-y-1.5">
        {steps.map((step, i) => (
          <li key={step.text} className="flex gap-2.5 text-sm">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-gray-100 text-[11px] font-semibold text-gray-600 dark:bg-gray-700 dark:text-gray-300">
              {i + 1}
            </span>
            <span className="min-w-0 text-gray-700 dark:text-gray-300">
              {step.text}
              {step.to && (
                <>
                  {' '}
                  <Link
                    to={step.to}
                    className="inline-flex items-center gap-0.5 font-medium text-brand-700 underline dark:text-brand-300"
                  >
                    {step.toLabel ?? 'Open'}
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Link>
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The refusals that are easiest to misread. */
function Gotchas({ gotchas }) {
  if (!gotchas?.length) return null;

  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        If it refuses, this is why
      </h3>
      <ul className="space-y-2">
        {gotchas.map((gotcha) => (
          <li
            key={gotcha.title}
            className="rounded-card border-l-4 border-amber-300 bg-status-warn-bg px-3 py-2 dark:border-amber-800 dark:bg-status-warn-bg-dk"
          >
            <p className="text-sm font-medium text-amber-900 dark:text-amber-100">{gotcha.title}</p>
            <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-100/80">{gotcha.body}</p>
            {gotcha.to && (
              <Link
                to={gotcha.to}
                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 underline dark:text-brand-300"
              >
                {gotcha.toLabel ?? 'Open'}
                <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * `**bold**` in the content, and nothing else.
 *
 * The content file is data, not markup, and a full Markdown renderer for one
 * emphasis style would be a dependency and an injection surface for a payoff
 * of exactly this.
 */
function emphasise(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={i} className="font-semibold text-gray-900 dark:text-gray-100">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    ),
  );
}

export default ManualPage;
