import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Check, ChevronRight, Copy, Search } from 'lucide-react';

import { styleFor } from './nodeStyles.js';

/**
 * What a node is, without opening it.
 *
 * A box on the canvas has room for a name, a kind and one line — enough to
 * follow a branch, not enough to answer "which class is this child in and who
 * do I ring about them". The drawer answers that, but opening a drawer to read
 * one phone number is three gestures for a glance.
 *
 * So it is a card you can use rather than only read: the pointer can move into
 * it, every value can be copied, and a long list inside it scrolls and can be
 * searched. That is why it is not `pointer-events-none` — a tooltip you cannot
 * reach is a tooltip you cannot copy a number out of, and copying the number
 * is most of why anybody hovers a parent.
 *
 * Nothing here is fetched. It is composed from the tree already in the browser,
 * so hovering costs nothing, and it shows no field the chart does not already
 * carry — anything behind `select: false` stays behind the screen that audits
 * reading it.
 */

/** Past this many children, the list gets its own search box. */
const SEARCHABLE_FROM = 8;

/** Field labels, by the key the server sends. Unknown keys are title-cased. */
const FIELD = {
  admissionNumber: 'Admission no.',
  usesTransport: 'Uses transport',
  registration: 'Registration',
  seats: 'Seats',
  status: 'Status',
  phone: 'Phone',
  email: 'Email',
};

const label = (key) =>
  FIELD[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

const shown = (value) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value);

/** A value, with the means to take it away. */
function Copyable({ children, value }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard access can be refused; the text is selectable either way.
    }
  };

  return (
    <span className="group/copy inline-flex min-w-0 items-center gap-1">
      {/* Selectable, because a refused clipboard should still leave a way. */}
      <span className="truncate select-text">{children}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${value}`}
        title={copied ? 'Copied' : `Copy ${value}`}
        className="shrink-0 rounded p-0.5 text-gray-300 opacity-0 transition hover:bg-gray-100 hover:text-brand-700 focus-visible:opacity-100 group-hover/copy:opacity-100 dark:hover:bg-gray-700"
      >
        {copied ? (
          <Check className="size-3 text-status-ok" aria-hidden="true" />
        ) : (
          <Copy className="size-3" aria-hidden="true" />
        )}
      </button>
    </span>
  );
}

/** The one line of ancestry, which is how two children of a name differ. */
function Trail({ trail }) {
  if (!trail?.length) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-1 text-[11px] text-gray-400">
      {trail.map((step, i) => (
        <span key={`${step.key}:${i}`} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3 shrink-0" aria-hidden="true" />}
          <span className="truncate">{step.label}</span>
        </span>
      ))}
    </div>
  );
}

function Row({ name, value }) {
  if (value === null || value === undefined || value === '') return null;

  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-[11px] text-gray-400">{name}</span>
      <span className="min-w-0 text-xs font-medium text-gray-800 dark:text-gray-100">
        <Copyable value={value}>{value}</Copyable>
      </span>
    </div>
  );
}

export function NodeHoverCard({ node, trail, maxHeight, onEnter, onLeave }) {
  const style = styleFor(node.kind);
  const Icon = style.icon;

  const [term, setTerm] = useState('');

  const fields = Object.entries(node.detail ?? {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );

  /*
   * What is underneath. A child's parents and their bus are the two things
   * somebody hovering a child actually wants, and both are already on the
   * node's own children — so this is a read of what is in hand, never a fetch.
   */
  // Memoised so the filter below does not rebuild on every render: `?? []`
  // is a fresh array each time, which is a changing dependency.
  const children = useMemo(() => node.children ?? [], [node.children]);

  const matching = useMemo(() => {
    const needle = term.trim().toLowerCase();
    if (!needle) return children;

    return children.filter((child) =>
      [child.label, child.caption, child.detail?.phone, child.detail?.email]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [children, term]);

  const searchable = children.length >= SEARCHABLE_FROM;

  return (
    <div
      role="tooltip"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      /*
       * A column, so the caller can cap its height near the bottom of the
       * window and have the sections inside give way in order: the heading
       * stays, the fields shrink, the list of children scrolls.
       */
      style={maxHeight ? { maxHeight } : undefined}
      className="flex w-80 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex shrink-0 items-start gap-2.5 border-b border-gray-100 px-3 py-2.5 dark:border-gray-700">
        <span className={clsx('grid size-8 shrink-0 place-items-center rounded-lg', style.solid)}>
          <Icon className="size-4" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
            <Copyable value={node.label}>{node.label}</Copyable>
          </p>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
            {style.label}
          </p>
          <Trail trail={trail} />
        </div>
      </div>

      {(fields.length > 0 || node.caption) && (
        <div className="min-h-0 shrink space-y-1 overflow-y-auto px-3 py-2">
          {node.caption && (
            <p className="truncate text-xs text-gray-600 select-text dark:text-gray-300">
              {node.caption}
            </p>
          )}
          {fields.map(([key, value]) => (
            <Row key={key} name={label(key)} value={shown(value)} />
          ))}
        </div>
      )}

      {children.length > 0 && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-gray-100 dark:border-gray-700">
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              Underneath
            </p>
            <span className="text-[11px] text-gray-400">
              {searchable && term ? `${matching.length} of ${children.length}` : children.length}
            </span>
          </div>

          {/*
            * Only once the list is long enough to need it. A search box above
            * three rows is furniture.
            */}
          {searchable && (
            <div className="relative shrink-0 px-3 pt-1.5">
              <Search
                className="pointer-events-none absolute left-4.5 top-1/2 size-3 -translate-y-1/2 text-gray-400"
                aria-hidden="true"
              />
              <input
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Filter these…"
                aria-label="Filter what is underneath"
                className="h-7 w-full rounded border border-gray-200 bg-white pl-6 pr-2 text-xs text-gray-800 placeholder:text-gray-400 focus:border-brand-400 focus:outline-none dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>
          )}

          {/* Capped and scrolled, so a class of thirty does not fill the screen. */}
          <ul className="min-h-0 max-h-56 flex-1 space-y-1 overflow-y-auto px-3 py-2">
            {matching.map((child, i) => {
              const childStyle = styleFor(child.kind);
              const contact = child.detail?.phone ?? child.detail?.email ?? null;

              return (
                <li key={`${child.key ?? child.label}:${i}`} className="flex items-start gap-1.5">
                  <span
                    className={clsx('mt-1 size-1.5 shrink-0 rounded-full', childStyle.accent)}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-gray-800 dark:text-gray-100">
                      <Copyable value={child.label}>{child.label}</Copyable>
                    </span>
                    <span className="block truncate text-[11px] text-gray-400">
                      {contact ? (
                        <Copyable value={contact}>
                          {childStyle.label} · {contact}
                        </Copyable>
                      ) : (
                        [childStyle.label, child.caption].filter(Boolean).join(' · ')
                      )}
                    </span>
                  </span>
                </li>
              );
            })}

            {matching.length === 0 && (
              <li className="py-1 text-[11px] text-gray-400">Nothing here matches that.</li>
            )}
          </ul>
        </div>
      )}

      {node.hasChildren && children.length === 0 && (
        <p className="shrink-0 border-t border-gray-100 px-3 py-2 text-[11px] text-gray-400 dark:border-gray-700">
          Open this node to load what is inside it.
        </p>
      )}
    </div>
  );
}

export default NodeHoverCard;
