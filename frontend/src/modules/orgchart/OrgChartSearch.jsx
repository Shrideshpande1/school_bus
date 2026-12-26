import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import clsx from 'clsx';
import { ChevronRight, Clock, Loader2, Search, SlidersHorizontal, X } from 'lucide-react';

import { orgChart } from '../../api/resources.js';
import { useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { selectTenant } from '../../store/authSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { Badge, Button, Input, Select } from '../../components/ui/index.js';
import { styleFor } from './nodeStyles.js';
import { clearRecent, readRecent, rememberRecent } from './recentSearches.js';
import { FILTER_PARAMS, filtersFor } from './kindFilters.js';

/**
 * Find anything in the school.
 *
 * The canvas draws only what has been opened, which makes a filter over what is
 * on screen useless for the thing people most want to search for: a child lives
 * behind a branch nobody has opened, so they are not in the browser to be
 * filtered. The server answers instead, and every match comes back with the
 * path from the school down to it — which is what the list shows under each
 * name, and what the canvas then opens its way along.
 *
 * The trail is the point of a result, not decoration. Two children called Aarav
 * are told apart by `Classes › Class 5 › Section A`, not by their names, and
 * the admission number underneath is the tiebreak when even that matches.
 *
 * Three ways in, because people arrive knowing different things: a name or an
 * admission number; a kind, when you know it is a bus and not a route; or a
 * class and section, when the question is "everyone in 7-B" and there is no
 * term to type at all.
 */

/** The kinds worth filtering by, and the permission each needs. */
const KINDS = [
  { kind: 'STUDENT', label: 'Students', one: 'student', permission: P.STUDENT_VIEW },
  { kind: 'BUS', label: 'Buses', one: 'bus', permission: P.BUS_VIEW },
  { kind: 'PARENT', label: 'Parents', one: 'parent', permission: P.PARENT_VIEW },
  { kind: 'TEACHER', label: 'Teachers', one: 'teacher', permission: P.TEACHER_VIEW },
  { kind: 'CLASS', label: 'Classes', one: 'class', permission: P.CLASS_VIEW },
  { kind: 'CONTRACTOR', label: 'Contractors', one: 'contractor', permission: P.CONTRACTOR_VIEW },
  { kind: 'ROUTE', label: 'Routes', one: 'route', permission: P.ROUTE_VIEW },
  { kind: 'STOP', label: 'Stops', one: 'stop', permission: P.STOP_VIEW },
  { kind: 'DRIVER', label: 'Drivers', one: 'driver', permission: P.DRIVER_VIEW },
  { kind: 'CARETAKER', label: 'Caretakers', one: 'caretaker', permission: P.CARETAKER_VIEW },
  { kind: 'DEVICE', label: 'Devices', one: 'device', permission: P.DEVICE_VIEW },
];

export function OrgChartSearch({ onPick }) {
  const { can } = usePermission();
  const tenant = useSelector(selectTenant);
  const schoolId = tenant?.schoolId;

  const [term, setTerm] = useState('');
  /*
   * One kind at a time, not several.
   *
   * What narrows a thing depends on what it is — a child by class and section,
   * a driver by the firm that employs them — so "students and buses at once"
   * has no set of dropdowns that means anything. Picking one kind is also the
   * commoner intent: people arrive knowing what they are looking for.
   */
  const [kind, setKind] = useState('');
  /** The chosen value of each of that kind's filters, by parameter name. */
  const [narrow, setNarrow] = useState({});
  /** Choices for each filter, once fetched. */
  const [choices, setChoices] = useState({});

  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState([]);

  const wrap = useRef(null);
  const debounced = useDebounced(term, 250);

  const kindChips = useMemo(() => KINDS.filter((k) => can(k.permission)), [can]);
  const fields = useMemo(() => (kind ? filtersFor(kind, can) : []), [kind, can]);
  const singular = useMemo(() => KINDS.find((k) => k.kind === kind)?.one ?? 'record', [kind]);
  const pickLabel = useMemo(
    () => singular.charAt(0).toUpperCase() + singular.slice(1),
    [singular],
  );
  const chosen = useMemo(
    () => Object.fromEntries(Object.entries(narrow).filter(([, v]) => v)),
    [narrow],
  );
  const filtered = Boolean(kind) || Object.keys(chosen).length > 0;

  useEffect(() => setRecent(readRecent(schoolId)), [schoolId]);

  /*
   * The choices for a filter are fetched when its kind is chosen, not before:
   * a school's contractors are of no interest to somebody looking for a child.
   */
  useEffect(() => {
    let live = true;

    for (const field of fields) {
      if (!field.load || choices[field.param]) continue;

      field
        .load()
        .then((rows) => live && setChoices((held) => ({ ...held, [field.param]: rows })))
        .catch(() => live && setChoices((held) => ({ ...held, [field.param]: [] })));
    }

    return () => {
      live = false;
    };
  }, [fields, choices]);

  const run = useCallback(() => {
    const q = debounced.trim();

    // Nothing to ask: the server wants two characters, or a filter instead.
    if (q.length < 2 && !filtered) {
      setResults([]);
      setLoading(false);
      return () => {};
    }

    let live = true;
    setLoading(true);

    orgChart
      .search(q.length >= 2 ? q : undefined, {
        // With a kind chosen the answer is a list to pick a name out of, so
        // ask for the register rather than a sample of it.
        limit: kind ? 100 : 20,
        kinds: kind ? [kind] : [],
        ...chosen,
      })
      .then((data) => {
        if (!live) return;
        setResults(data.matches ?? []);
        setActive(0);
        setOpen(true);
      })
      .catch(() => live && setResults([]))
      .finally(() => live && setLoading(false));

    return () => {
      live = false;
    };
  }, [debounced, kind, chosen, filtered]);

  useEffect(() => run(), [run]);

  // Click away, bound on the document so it works before anything is focused.
  useEffect(() => {
    if (!open && !filtering) return undefined;

    const away = (event) => {
      if (!wrap.current?.contains(event.target)) {
        setOpen(false);
        setFiltering(false);
      }
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open, filtering]);

  const choose = (match) => {
    if (!match) return;

    setRecent(rememberRecent(schoolId, match));
    setOpen(false);
    setFiltering(false);
    setTerm('');

    /*
     * The filter and its results are kept. Picking one child out of a class is
     * rarely the only thing somebody wants from that class, and rebuilding the
     * cascade — kind, class, section — to reach the next name would be three
     * choices to repeat a question already asked.
     */
    onPick(match);
  };

  /** Picking the one already picked clears it, so there is always a way back. */
  const chooseKind = (next) => {
    setKind((held) => (held === next ? '' : next));
    // The old kind's narrowing means nothing to the new one.
    setNarrow({});
  };

  const setFilter = (param, value) =>
    setNarrow((held) => {
      const next = { ...held, [param]: value };

      // A dependent filter belongs to the value above it: changing the class
      // leaves a section that is not in it.
      for (const field of fields) {
        if (field.dependsOn === param) delete next[field.param];
      }

      return next;
    });

  const clearFilters = () => {
    setKind('');
    setNarrow({});
  };

  /** What the list is showing: results, or the last few records opened. */
  const showingRecent = open && !loading && debounced.trim().length < 2 && !filtered;
  const rows = showingRecent ? recent : results;

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      setOpen(false);
      setFiltering(false);
      return;
    }
    if (!rows.length) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => (i + 1) % rows.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (i - 1 + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(rows[active]);
    }
  };

  const listOpen = open && (rows.length > 0 || debounced.trim().length >= 2 || filtered);

  return (
    <div className="relative min-w-0 flex-1 sm:max-w-md" ref={wrap}>
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2 top-1/2 z-10 size-4 -translate-y-1/2 text-gray-400"
            aria-hidden="true"
          />

          <Input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            placeholder="Name, admission number, bus…"
            aria-label="Search the school"
            role="combobox"
            aria-expanded={listOpen}
            aria-autocomplete="list"
            className="h-8 pl-8 pr-8"
          />

          {loading && (
            <Loader2
              className="absolute right-2 top-1/2 size-4 -translate-y-1/2 animate-spin text-gray-400"
              aria-hidden="true"
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => setFiltering((f) => !f)}
          aria-expanded={filtering}
          aria-label="Filters"
          title="Filters"
          className={clsx(
            'relative grid size-8 shrink-0 place-items-center rounded transition',
            filtered || filtering
              ? 'bg-brand-50 text-brand-700 dark:bg-gray-700 dark:text-brand-300'
              : 'text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700',
          )}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          {filtered && (
            <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-brand-600" aria-hidden="true" />
          )}
        </button>
      </div>

      {filtering && (
        <div className="absolute left-0 right-0 top-10 z-50 rounded-lg border border-gray-200 bg-white p-3 shadow-xl dark:border-gray-700 dark:bg-gray-800">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Look only in
            </h3>
            {filtered && (
              <Button size="sm" variant="ghost" icon={X} onClick={clearFilters}>
                Clear
              </Button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {kindChips.map((entry) => {
              const on = kind === entry.kind;
              return (
                <button
                  key={entry.kind}
                  type="button"
                  aria-pressed={on}
                  onClick={() => chooseKind(entry.kind)}
                  className={clsx(
                    'rounded-full border px-2.5 py-1 text-xs font-medium transition',
                    on
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-gray-700 dark:text-brand-300'
                      : 'border-gray-200 text-gray-600 hover:border-brand-400 dark:border-gray-600 dark:text-gray-300',
                  )}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>

          {/*
            * The chosen kind's own narrowing. What narrows a thing depends on
            * what it is, so these appear only once a kind is picked — and a
            * kind that a school has few of has none, because a dropdown to
            * narrow a list of four is furniture.
            */}
          {fields.length > 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {fields.map((field) => {
                const list = field.derive
                  ? field.derive(narrow, choices)
                  : (choices[field.param] ?? []);
                const blocked = field.dependsOn && !narrow[field.dependsOn];

                return (
                  <Select
                    key={field.param}
                    label={field.label}
                    placeholder={blocked ? `Choose a ${field.dependsOn === 'classId' ? 'class' : 'value'} first` : field.placeholder}
                    disabled={blocked || list.length === 0}
                    options={list.map(({ value, label: text }) => ({ value, label: text }))}
                    value={narrow[field.param] ?? ''}
                    onChange={(e) => setFilter(field.param, e.target.value)}
                  />
                );
              })}
            </div>
          )}

          {/*
            * The last step of the cascade: the records themselves.
            *
            * Narrowing to a class and a section answers "which children", and
            * the thing somebody came to do is pick one of them — so the names
            * are here, below the dropdowns that produced them, rather than in
            * a list somewhere else. Choosing one opens the way to it on the
            * canvas and rings it.
            */}
          {kind && (
            <div className="mt-3">
              <Select
                label={pickLabel}
                placeholder={
                  loading
                    ? 'Looking…'
                    : results.length
                      ? `Pick a ${singular} (${results.length})`
                      : `No ${KINDS.find((k) => k.kind === kind)?.label.toLowerCase()} match`
                }
                disabled={loading || results.length === 0}
                options={results.map((m) => ({
                  value: m.key,
                  // The trail's last step tells two of a name apart.
                  label: m.caption ? `${m.label} — ${m.caption}` : m.label,
                }))}
                value=""
                onChange={(e) => {
                  const picked = results.find((m) => m.key === e.target.value);
                  if (picked) choose(picked);
                }}
              />
            </div>
          )}

          {filtered && (
            <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">
              {results.length
                ? 'Picking one opens the way to it and rings it on the canvas.'
                : 'Narrow it, or type a name. No term is needed with a filter.'}
            </p>
          )}
        </div>
      )}

      {listOpen && !filtering && (
        <div
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-10 z-40 max-h-[26rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-xl dark:border-gray-700 dark:bg-gray-800"
        >
          {showingRecent && recent.length > 0 && (
            <div className="flex items-center justify-between px-3 py-1">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                <Clock className="size-3" aria-hidden="true" />
                Recent
              </span>
              <button
                type="button"
                onClick={() => setRecent(clearRecent(schoolId))}
                className="text-[11px] text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
              >
                Clear
              </button>
            </div>
          )}

          {rows.length === 0 && !loading && (
            <p className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
              {debounced.trim() || filtered
                ? `Nothing in this school matches${debounced.trim() ? ` “${debounced.trim()}”` : ' that filter'}.`
                : 'Search by name, admission number or fleet number.'}
            </p>
          )}

          {rows.map((match, index) => {
            const style = styleFor(match.kind);
            const Icon = style.icon;

            return (
              <button
                key={`${match.key}:${index}`}
                type="button"
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(match)}
                className={clsx(
                  'flex w-full items-start gap-2.5 px-3 py-2 text-left transition',
                  index === active
                    ? 'bg-brand-50 dark:bg-gray-700'
                    : 'hover:bg-gray-50 dark:hover:bg-gray-700/60',
                )}
              >
                <span className={clsx('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg', style.solid)}>
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {match.label}
                    </span>
                    {/* The role, beside the name, as a word. */}
                    <span
                      className={clsx(
                        'shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide',
                        style.pill,
                      )}
                    >
                      {style.label}
                    </span>
                  </span>

                  {/* The chain: how you would have got here by hand. */}
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[11px] text-gray-500 dark:text-gray-400">
                    {(match.trail ?? []).map((part, i) => (
                      <span key={`${part}:${i}`} className="flex items-center gap-1">
                        {i > 0 && <ChevronRight className="size-3 text-gray-300" aria-hidden="true" />}
                        <span className="truncate">{part}</span>
                      </span>
                    ))}
                  </span>

                  {match.caption && (
                    <span className="block truncate text-[11px] text-gray-400">{match.caption}</span>
                  )}

                  {/*
                    * A record that exists but has no node — a driver nobody has
                    * given a bus. Worth finding, often precisely because of it,
                    * so the row says why rather than silently doing nothing.
                    */}
                  {match.reachable === false && match.hint && (
                    <span className="mt-0.5 block text-[11px] font-medium text-status-warn">
                      {match.hint}
                    </span>
                  )}
                </span>
              </button>
            );
          })}

          {/* What is narrowing this list, and the one click that stops it. */}
          {filtered && rows.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-3 py-1.5 dark:border-gray-700">
              <Badge tone="info">
                {[
                  KINDS.find((k) => k.kind === kind)?.label,
                  ...fields
                    .filter((f) => narrow[f.param])
                    .map((f) => f.label.toLowerCase()),
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Filtered'}
              </Badge>
              <button
                type="button"
                onClick={clearFilters}
                className="text-[11px] text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default OrgChartSearch;
