import clsx from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from './Feedback.jsx';
import { Button, IconButton } from './Button.jsx';
import { ListCard, ListSummary, ListToolbar } from './ListShell.jsx';

/**
 * Table with search, pagination and the four states every list needs:
 * loading, error, empty, and populated.
 *
 * Responsive by rendering twice rather than by scrolling a wide table
 * sideways. A table squeezed onto a phone is unreadable, and the office staff
 * who use these screens are as likely to be on a phone as at a desk — so small
 * screens get stacked cards built from the same column definitions.
 */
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
  /**
   * A tab strip for the band itself — `[{ value, label, count? }]`.
   *
   * Tabs that switch which rows a table shows belong *to* that table, so they
   * sit on its toolbar row rather than floating above the box. A strip on the
   * page background and a separate card of rows reads as two things; moving a
   * tab then looks like it might replace the whole screen rather than refill
   * the list underneath it.
   */
  tabs,
  activeTab,
  onTabChange,
  tabsLabel = 'Sections',
  panelId,
  /** Narrowing controls for the toolbar — see `ListToolbar`'s `filters`. */
  filters,
  /**
   * Stretch the list to the bottom of the window.
   *
   * On by default. A list sized to its own rows leaves the rest of the screen
   * as empty page behind it — nine buses on a 1080p monitor ended a third of
   * the way down, and the eye reads that gap as "something failed to load"
   * rather than "that is all of them". Filling means the rows scroll inside
   * the box instead of the page scrolling around it, so the heading, the
   * controls and the count stay put while the rows move under them.
   *
   * Pass `false` on a screen where the list is one panel among several and
   * has no claim on the whole window.
   */
  fill = true,
}) {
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
    <ListCard
      className={clsx(
        fill && [
          'flex flex-col',
          /* Below `lg` the small-screen header is still above this. */
          'min-h-[calc(100dvh-8rem)]',
          'lg:min-h-[calc(100dvh-5rem)]',
        ],
      )}
    >
      <ListToolbar
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={onTabChange}
        tabsLabel={tabsLabel}
        panelId={panelId}
        onSearch={onSearch}
        searchValue={searchValue}
        searchPlaceholder={searchPlaceholder}
        filters={filters}
        toolbar={toolbar}
        actions={actions}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />

      <ListSummary summary={summary} />

      {/* `min-h-0` so this may shrink inside the flex column; without it a
          long table pushes the box past the window instead of scrolling. */}
      <div className={clsx(fill && 'flex min-h-0 flex-1 flex-col')}>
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
            <div
              className={clsx(
                'overflow-auto',
                fill ? 'min-h-0 flex-1' : 'max-h-[70vh]',
              )}
            >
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
                            'sticky top-0 z-10 bg-gray-100 px-4 py-2.5 text-xs font-semibold',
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
                                'group inline-flex items-center gap-1',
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

            {/*
              Phone: the same columns, stacked.

              The card is only a button when there is something to click. It
              used to be a *disabled* button when there was not — which is both
              pointless and, on any table whose actions are not hidden here,
              invalid: a row action is itself a button, and a button cannot
              contain one.
            */}
            <ul className="divide-y divide-gray-100 sm:hidden dark:divide-gray-700">
              {items.map((row) => {
                const fields = (
                  <dl className="space-y-1">
                    {columns
                      .filter((col) => !col.hideOnMobile)
                      .map((col) => (
                        <div key={col.key} className="flex items-baseline justify-between gap-3">
                          <dt className="shrink-0 text-xs text-gray-400 dark:text-gray-500">
                            {col.header}
                          </dt>
                          <dd className="min-w-0 text-right text-sm text-gray-900 dark:text-gray-100">
                            {col.render(row)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                );

                return (
                  <li key={rowKey(row)}>
                    {onRowClick ? (
                      <button
                        type="button"
                        onClick={() => onRowClick(row)}
                        className="w-full px-4 py-3 text-left"
                      >
                        {fields}
                      </button>
                    ) : (
                      <div className="px-4 py-3">{fields}</div>
                    )}
                  </li>
                );
              })}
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
    </ListCard>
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
