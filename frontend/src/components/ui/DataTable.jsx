import clsx from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
} from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from './Feedback.jsx';
import { Button, IconButton } from './Button.jsx';

/**
 * Table with search, pagination and the four states every list needs:
 * loading, error, empty, and populated.
 *
 * Responsive by rendering twice rather than by scrolling a wide table
 * sideways. A table squeezed onto a phone is unreadable, and the office staff
 * who use these screens are as likely to be on a phone as at a desk — so small
 * screens get stacked cards built from the same column definitions.
 */
/** Chip accents, reusing the product's status vocabulary rather than new colours. */
const SUMMARY_TONES = {
  idle: 'text-gray-400 dark:text-gray-500',
  ok: 'text-status-ok dark:text-status-ok-dk',
  warn: 'text-status-warn dark:text-status-warn-dk',
  danger: 'text-status-danger dark:text-status-danger-dk',
  info: 'text-brand-500',
};

export function DataTable({
  columns,
  items,
  loading,
  error,
  isEmpty,
  meta,
  onPage,
  onSearch,
  searchValue,
  searchPlaceholder = 'Search…',
  onRetry,
  onRowClick,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  emptyAction,
  rowKey = (row) => row._id ?? row.publicId,
  toolbar,
  /**
   * Sorting is server-side: the repositories allowlist which fields may be
   * sorted on (an unchecked `sort` lets a caller order by a field they cannot
   * read and infer its values), so the table reports the intent and the caller
   * turns it into a query. A column opts in with `sortKey`.
   */
  sort,
  onSort,
  /** Shown beside the search box when given. The reference puts one on every table. */
  onRefresh,
  refreshing = false,
  /**
   * The chip row above the table — `[{ label, value, count, tone, icon }]`.
   *
   * The reference puts one on every list: the totals that answer "what is in
   * here" before you read a single row, and which otherwise need a query the
   * user has to think of. Chips are not filters; they are the shape of the
   * data.
   */
  summary,
  /** Right-hand toolbar slot — an Add button, a view toggle, an export. */
  actions,
}) {
  const showControls = Boolean(onSearch || toolbar || onRefresh || actions);

  /** `name` → `-name` → unsorted, which is what a third click should do. */
  const toggleSort = (key) => {
    if (!onSort) return;
    if (sort === key) onSort(`-${key}`);
    else if (sort === `-${key}`) onSort(undefined);
    else onSort(key);
  };

  return (
    /*
      One container, four bands: toolbar, summary, heading, rows — with the
      footer closing it. The reference does it this way and it is right: a
      search box floating on the page background, a separate bordered strip of
      totals and then a third box of rows reads as three unrelated things that
      happen to be stacked. A list is one object, and its controls belong to it.
    */
    <div className="overflow-hidden rounded border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
      {showControls && (
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-3 py-2 dark:border-gray-700">
          {onSearch && (
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-gray-400 dark:text-gray-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchValue ?? ''}
                onChange={(e) => onSearch(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="block w-full rounded-sm border border-gray-300 bg-white py-1 pl-8 pr-2 text-sm placeholder:text-gray-400 focus:border-brand-400 focus:outline-none dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
              />
            </div>
          )}

          {toolbar && <div className="flex items-center gap-2">{toolbar}</div>}

          <div className="ml-auto flex items-center gap-1">
            {actions}
            {onRefresh && (
              <IconButton
                icon={RefreshCw}
                label="Refresh"
                variant="secondary"
                size="sm"
                onClick={onRefresh}
                disabled={refreshing}
                className={refreshing ? 'animate-spin' : undefined}
              />
            )}
          </div>
        </div>
      )}

      {summary?.length > 0 && (
        <div className="flex flex-wrap border-b border-gray-200 dark:border-gray-700">
          {summary.map((chip) => (
            <div
              key={chip.label}
              className="flex items-center gap-1.5 border-r border-gray-200 px-3 py-1.5 last:border-r-0 dark:border-gray-700"
            >
              {chip.icon && (
                <chip.icon
                  className={clsx('size-3.5 shrink-0', SUMMARY_TONES[chip.tone] ?? SUMMARY_TONES.idle)}
                  aria-hidden="true"
                />
              )}
              {/* One line, as the reference has it: label, value, count. */}
              <span className="text-xs text-gray-500 dark:text-gray-400">{chip.label}</span>
              <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                {chip.value}
              </span>
              {chip.count != null && (
                <span className="text-xs tabular-nums text-gray-400 dark:text-gray-500">
                  ({chip.count})
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      <div>
        {error && <ErrorState error={error} onRetry={onRetry} className="m-4" />}

        {!error && loading && <LoadingState />}

        {!error && !loading && isEmpty && (
          <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
        )}

        {!error && !loading && !isEmpty && (
          <>
            {/*
              Desk. The heading is grey and sticky, per the reference's table
              contract: `gray-100` fill, `gray-700` labels — the paler
              `gray-500` it replaces was tuned for a white heading and sits at
              about 3.4:1 on the fill.

              The fill has to be on the `<th>` itself rather than the row: a
              sticky cell paints its own background over the row's, and a
              collapsed border does not reliably paint on one either, which is
              what the shadow underneath is for.
            */}
            <div className="max-h-[70vh] overflow-auto">
              <table className="hidden w-full text-left text-sm sm:table">
                <thead>
                  <tr>
                    {columns.map((col) => {
                      const sortable = Boolean(col.sortKey && onSort);
                      const active = sortable && (sort === col.sortKey || sort === `-${col.sortKey}`);
                      const descending = sort === `-${col.sortKey}`;

                      return (
                        <th
                          key={col.key}
                          scope="col"
                          // Announces the direction to a screen reader, which an
                          // arrow glyph alone does not.
                          aria-sort={
                            active ? (descending ? 'descending' : 'ascending') : undefined
                          }
                          className={clsx(
                            'sticky top-0 z-10 bg-gray-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider',
                            'text-gray-700 shadow-[inset_0_-1px_0_theme(colors.gray.300)]',
                            'dark:bg-gray-700 dark:text-gray-200 dark:shadow-[inset_0_-1px_0_theme(colors.gray.600)]',
                            col.align === 'right' && 'text-right',
                            col.className,
                          )}
                        >
                          {sortable ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(col.sortKey)}
                              className={clsx(
                                'group inline-flex items-center gap-1 uppercase tracking-wider',
                                'hover:text-brand-600 dark:hover:text-brand-400',
                                active && 'text-brand-600 dark:text-brand-400',
                              )}
                            >
                              {col.header}
                              {/* The idle arrow stays visible: it is the only
                                  hint that the column can be sorted at all. */}
                              <ArrowUpDown
                                className={clsx(
                                  'size-3 shrink-0',
                                  active ? 'opacity-0' : 'opacity-40 group-hover:opacity-70',
                                )}
                                aria-hidden="true"
                              />
                              {active && (
                                <span className="-ml-4" aria-hidden="true">
                                  {descending ? (
                                    <ArrowDown className="size-3" />
                                  ) : (
                                    <ArrowUp className="size-3" />
                                  )}
                                </span>
                              )}
                            </button>
                          ) : (
                            col.header
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                {/* Zebra and hover come from `tbl-zebra` in index.css, at zero
                    specificity, so a row tinted for meaning still wins. */}
                <tbody className="tbl-zebra">
                  {items.map((row) => (
                    <tr
                      key={rowKey(row)}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={clsx(onRowClick && 'cursor-pointer')}
                    >
                      {columns.map((col) => (
                        <td
                          key={col.key}
                          className={clsx(
                            'px-4 py-2.5 align-middle text-gray-800 dark:text-gray-200',
                            col.align === 'right' && 'text-right',
                          )}
                        >
                          {col.render(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phone: the same columns, stacked. */}
            <ul className="divide-y divide-gray-100 sm:hidden dark:divide-gray-700">
              {items.map((row) => (
                <li key={rowKey(row)}>
                  <button
                    type="button"
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    disabled={!onRowClick}
                    className="w-full px-4 py-3 text-left disabled:cursor-default"
                  >
                    <dl className="space-y-1">
                      {columns
                        .filter((col) => !col.hideOnMobile)
                        .map((col) => (
                          <div key={col.key} className="flex items-baseline justify-between gap-3">
                            <dt className="shrink-0 text-xs uppercase tracking-wider text-gray-400 dark:text-gray-500">
                              {col.header}
                            </dt>
                            <dd className="min-w-0 text-right text-sm text-gray-900 dark:text-gray-100">
                              {col.render(row)}
                            </dd>
                          </div>
                        ))}
                    </dl>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {!loading && !error && !isEmpty && meta?.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-3 py-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
          <span>
            Showing {items.length} of {meta.total.toLocaleString()}
          </span>
          {meta.pageCount > 1 && <Pagination meta={meta} onPage={onPage} />}
        </div>
      )}
    </div>
  );
}

export function Pagination({ meta, onPage }) {
  const { page, pageCount, total, limit } = meta;
  const first = (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-300"
    >
      <p className="tabular-nums">
        {first}–{last} of {total}
      </p>

      <div className="flex items-center gap-1">
        <IconButton
          icon={ChevronLeft}
          label="Previous page"
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        />
        <span className="px-2 tabular-nums" aria-current="page">
          {page} / {pageCount}
        </span>
        <IconButton
          icon={ChevronRight}
          label="Next page"
          variant="secondary"
          size="sm"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        />
      </div>
    </nav>
  );
}

/** Primary cell: a name with a secondary line under it. */
export const NameCell = ({ title, subtitle }) => (
  <div className="min-w-0">
    {/* `title` on a truncated cell: the full value is still reachable on hover,
        which is the only way a clipped name is recoverable without a detail view. */}
    <p
      className="truncate font-medium text-gray-900 dark:text-gray-100"
      title={typeof title === 'string' ? title : undefined}
    >
      {title ?? <span className="text-gray-400">—</span>}
    </p>
    {subtitle && (
      <p
        className="truncate text-xs text-gray-500 dark:text-gray-400"
        title={typeof subtitle === 'string' ? subtitle : undefined}
      >
        {subtitle}
      </p>
    )}
  </div>
);

/** Public identifiers are monospaced so they are easy to read aloud and compare. */
export const IdCell = ({ value }) => (
  <span className="font-mono text-xs text-gray-500 dark:text-gray-400">{value ?? '—'}</span>
);

/** Row actions. Stops the click reaching an `onRowClick` handler. */
export const RowActions = ({ children }) => (
  <div
    className="flex items-center justify-end gap-1"
    onClick={(e) => e.stopPropagation()}
    role="presentation"
  >
    {children}
  </div>
);

export default DataTable;
