import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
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
}) {
  const showControls = Boolean(onSearch || toolbar);

  return (
    <div className="space-y-3">
      {showControls && (
        <div className="flex flex-wrap items-center gap-3">
          {onSearch && (
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchValue ?? ''}
                onChange={(e) => onSearch(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="block w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-600 focus:ring-1 focus:ring-brand-600"
              />
            </div>
          )}
          {toolbar && <div className="flex items-center gap-2">{toolbar}</div>}
        </div>
      )}

      <div className="overflow-hidden rounded-card bg-white shadow-sm ring-1 ring-slate-200">
        {error && <ErrorState error={error} onRetry={onRetry} className="m-4" />}

        {!error && loading && <LoadingState />}

        {!error && !loading && isEmpty && (
          <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
        )}

        {!error && !loading && !isEmpty && (
          <>
            {/* Desk */}
            <table className="hidden w-full text-left text-sm sm:table">
              <thead className="border-b border-slate-200 bg-slate-50/60">
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      className={clsx(
                        'px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500',
                        col.align === 'right' && 'text-right',
                        col.className,
                      )}
                    >
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={clsx(onRowClick && 'cursor-pointer hover:bg-slate-50')}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={clsx('px-4 py-3 align-middle', col.align === 'right' && 'text-right')}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Phone: the same columns, stacked. */}
            <ul className="divide-y divide-slate-100 sm:hidden">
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
                            <dt className="shrink-0 text-xs uppercase tracking-wide text-slate-400">
                              {col.header}
                            </dt>
                            <dd className="min-w-0 text-right text-sm text-slate-900">{col.render(row)}</dd>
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

      {meta?.pageCount > 1 && <Pagination meta={meta} onPage={onPage} />}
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
      className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600"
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
    <p className="truncate font-medium text-slate-900">{title}</p>
    {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
  </div>
);

/** Public identifiers are monospaced so they are easy to read aloud and compare. */
export const IdCell = ({ value }) => (
  <span className="font-mono text-xs text-slate-500">{value}</span>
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
