import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  ArrowRight,
  Bus,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Link2,
  Map,
  Play,
  Route as RouteIcon,
  School,
  TriangleAlert,
  User,
  Users,
} from 'lucide-react';

import { Button } from '../../components/ui/index.js';

/**
 * The setup journey: eight stages across the top, one of them open below.
 *
 * The other charts in this manual are read. This one is walked, and the
 * difference drove every decision in it:
 *
 *   **The stages run horizontally and the steps inside them run horizontally
 *   too.** Left to right is how a sequence is read, and seeing the whole route
 *   before starting it is what stops somebody doing stage six first and
 *   finding out at stage seven.
 *
 *   **It is the WAI-ARIA tabs pattern**, not a list of toggles. Arrow keys walk
 *   the stages, only the open one is in the tab order, and the panel is
 *   labelled by its stage — so the horizontal reading order is real to a
 *   keyboard and a screen reader, not just to the eye.
 *
 *   **Every stage answers four questions, in the same order every time**: what
 *   do I click, what is compulsory, what do I do in the awkward case, and how
 *   do I know I have finished. The fourth is the one usually missing from
 *   documentation, and it is the reason people stop halfway and assume they
 *   are done.
 *
 *   **Below `sm` the same thing stacks vertically.** The arrows turn to point
 *   down rather than becoming a horizontal scroll nobody discovers.
 */

/** Icons live here, not in the content file, which stays plain data. */
const ICONS = {
  school: School,
  bus: Bus,
  map: Map,
  user: User,
  link: Link2,
  users: Users,
  route: RouteIcon,
  play: Play,
};

/** An arrow between two cards: rightwards on a wide screen, down on a narrow one. */
function Arrow({ className }) {
  return (
    <span className={clsx('flex shrink-0 items-center justify-center', className)} aria-hidden="true">
      <ChevronRight className="hidden size-4 text-gray-300 sm:block dark:text-gray-600" />
      <ChevronDown className="size-4 text-gray-300 sm:hidden dark:text-gray-600" />
    </span>
  );
}

export function SetupJourney({ journey }) {
  const { stages } = journey;
  const [openId, setOpenId] = useState(stages[0].id);
  const rail = useRef(null);

  const index = stages.findIndex((stage) => stage.id === openId);
  const stage = stages[index];
  const StageIcon = ICONS[stage.icon] ?? Check;

  /* The tabs pattern's keyboard contract, same as `components/ui/Tabs.jsx`. */
  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' }[
      event.key
    ];
    if (!step) return;
    event.preventDefault();

    const next =
      step === 'first'
        ? 0
        : step === 'last'
          ? stages.length - 1
          : (index + step + stages.length) % stages.length;

    setOpenId(stages[next].id);
    rail.current?.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  const go = (to) => {
    setOpenId(stages[to].id);
    // Optional on the method, not just the element: jsdom does not implement
    // it, and a test suite should not be the thing that discovers that.
    rail.current?.querySelectorAll('[role="tab"]')[to]?.scrollIntoView?.({
      block: 'nearest',
      inline: 'center',
    });
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600 dark:text-gray-400">{journey.lead}</p>

      {/* The whole route, before anybody starts walking it. */}
      <div
        ref={rail}
        role="tablist"
        aria-label="Setting a school up, stage by stage"
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-stretch"
      >
        {stages.map((item, i) => {
          const Icon = ICONS[item.icon] ?? Check;
          const selected = item.id === openId;

          return (
            <div key={item.id} className="flex items-stretch gap-1 sm:contents">
              {i > 0 && <Arrow className="self-center px-0.5 sm:self-auto" />}

              <button
                type="button"
                role="tab"
                id={`stage-${item.id}`}
                aria-selected={selected}
                aria-controls="journey-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => setOpenId(item.id)}
                className={clsx(
                  /*
                   * A floor on the width, not just a share of it. Eight equal
                   * columns on a 1360px screen leaves about 128px each, which
                   * truncates half the names — and a stage rail whose labels
                   * read "Route …" and "Crew …" is worse than one that wraps
                   * onto a second row.
                   */
                  'flex min-w-0 flex-1 items-center gap-2 rounded-card border px-2.5 py-2 text-left transition-colors sm:min-w-[8.5rem]',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400',
                  /*
                   * Only two states: the one that is open, and the rest.
                   * Stages behind the open one were tinted as finished, and
                   * that was a lie — pressing stage seven does not mean the
                   * first six are done, and a reader who had done none of
                   * them would have been told they had.
                   */
                  selected
                    ? 'border-brand-500 bg-brand-50 dark:border-brand-500 dark:bg-brand-900/40'
                    : 'border-gray-200 bg-white hover:border-gray-300 dark:border-gray-700 dark:bg-gray-800',
                )}
              >
                <span
                  className={clsx(
                    'grid size-7 shrink-0 place-items-center rounded-sm',
                    selected
                      ? 'bg-brand-600 text-white'
                      : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300',
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </span>

                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                    Stage {i + 1}
                  </span>
                  <span
                    className={clsx(
                      'block truncate text-xs font-semibold',
                      selected
                        ? 'text-brand-800 dark:text-brand-100'
                        : 'text-gray-800 dark:text-gray-100',
                    )}
                  >
                    {item.short}
                  </span>
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* The open stage. */}
      <div
        id="journey-panel"
        role="tabpanel"
        aria-labelledby={`stage-${stage.id}`}
        tabIndex={-1}
        className="rounded-card border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
      >
        <div className="flex flex-wrap items-start gap-3 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-brand-600 text-white">
            <StageIcon className="size-5" aria-hidden="true" />
          </span>

          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              Stage {index + 1} of {stages.length}
              {stage.required ? ' · compulsory' : ' · the office does none of this'}
            </p>
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {stage.title}
            </h3>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{stage.why}</p>
          </div>

          {/*
            A Link, dressed as the primary button. `Button` always renders a
            `<button>`, and this has to be a real anchor: it is the one control
            on the panel somebody will want to open in a new tab, so they can
            do the stage with the instructions still beside them.
          */}
          {stage.where && (
            <Link
              to={stage.where.to}
              className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded bg-brand-500 px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-brand-600 active:bg-brand-700"
            >
              {stage.where.label}
              <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
            </Link>
          )}
        </div>

        <div className="space-y-4 px-4 py-4">
          {/* What to click, in order. */}
          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Do this, in this order
            </h4>

            <ol className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-stretch">
              {stage.steps.map((step, i) => (
                <li key={step.label} className="flex items-stretch gap-1 sm:contents">
                  {i > 0 && <Arrow className="self-center px-0.5 sm:self-auto" />}

                  <div className="min-w-0 flex-1 rounded-card border border-brand-200 bg-brand-50 px-2.5 py-2 sm:min-w-[9.5rem] sm:max-w-[13rem] dark:border-brand-900 dark:bg-brand-900/25">
                    <span className="inline-flex size-5 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white">
                      {i + 1}
                    </span>
                    <p className="mt-1 text-xs font-semibold text-gray-900 dark:text-gray-100">
                      {step.label}
                    </p>
                    {step.detail && (
                      <p className="mt-0.5 text-[11px] leading-snug text-gray-600 dark:text-gray-400">
                        {step.detail}
                      </p>
                    )}
                    {step.to && (
                      <Link
                        to={step.to}
                        className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-brand-700 underline dark:text-brand-300"
                      >
                        {step.toLabel ?? 'Open'}
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Compulsory, and the awkward cases. */}
            <section className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                What is compulsory, and what if
              </h4>

              {stage.rules.map((rule) =>
                rule.kind === 'must' ? (
                  <div
                    key={rule.text}
                    className="flex gap-2 rounded-card border-l-4 border-amber-300 bg-status-warn-bg px-3 py-2 dark:border-amber-800 dark:bg-status-warn-bg-dk"
                  >
                    <CircleAlert
                      className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
                      aria-hidden="true"
                    />
                    <p className="text-xs text-amber-900 dark:text-amber-100">
                      <span className="font-semibold">Must: </span>
                      {rule.text}
                    </p>
                  </div>
                ) : (
                  <div
                    key={rule.q}
                    className="rounded-card border border-gray-200 px-3 py-2 dark:border-gray-700"
                  >
                    <p className="flex gap-2 text-xs font-semibold text-gray-900 dark:text-gray-100">
                      <CircleHelp className="mt-px size-4 shrink-0 text-gray-400" aria-hidden="true" />
                      {rule.q}
                    </p>
                    <p className="mt-1 pl-6 text-xs text-gray-600 dark:text-gray-400">{rule.a}</p>
                    {rule.to && (
                      <Link
                        to={rule.to}
                        className="ml-6 mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-brand-700 underline dark:text-brand-300"
                      >
                        {rule.toLabel ?? 'Open'}
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                ),
              )}
            </section>

            {/* The consequence, and the finishing test. */}
            <section className="space-y-2">
              {stage.skip && (
                <div className="rounded-card border-l-4 border-red-300 bg-status-danger-bg px-3 py-2 dark:border-red-800 dark:bg-status-danger-bg-dk">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-red-900 dark:text-red-100">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                    If you skip this stage
                  </p>
                  <p className="mt-1 text-xs text-red-900/90 dark:text-red-100/90">{stage.skip}</p>
                </div>
              )}

              <div className="rounded-card border-l-4 border-green-300 bg-status-ok-bg px-3 py-2 dark:border-green-800 dark:bg-status-ok-bg-dk">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-green-900 dark:text-green-100">
                  <Check className="size-4 shrink-0" aria-hidden="true" />
                  You have finished this stage when
                </p>
                <p className="mt-1 text-xs text-green-900/90 dark:text-green-100/90">{stage.done}</p>
              </div>
            </section>
          </div>

          {/* Walking it in order, without going back to the rail. */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3 dark:border-gray-700">
            <Button
              size="sm"
              variant="secondary"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              Previous stage
            </Button>

            <p className="text-xs text-gray-500 dark:text-gray-400">
              {index + 1} of {stages.length}
            </p>

            {index < stages.length - 1 ? (
              <Button size="sm" iconRight={ArrowRight} onClick={() => go(index + 1)}>
                Next: {stages[index + 1].short}
              </Button>
            ) : (
              <span className="text-xs font-medium text-green-700 dark:text-green-300">
                That is the whole thing.
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SetupJourney;
