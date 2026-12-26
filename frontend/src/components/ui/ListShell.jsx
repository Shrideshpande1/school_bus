/**
 * The container every list on this product shares.
 *
 * One white box with bands stacked inside it — tabs and controls, then the
 * totals, then the rows, then the footer. The alternative, which this replaced,
 * was a tab strip floating on the page background, a separate bordered strip of
 * counts and then a third box of rows: three things that happen to be stacked
 * rather than one object. It also made a tab look like it might replace the
 * whole screen, when all it does is refill the list underneath it.
 *
 * `DataTable` is built from these and is what most screens want. They are
 * exported separately for the lists that are not tables — safety's emergencies
 * are rows with their own controls, and duplicating the bands there would let
 * the two drift apart.
 */
import clsx from 'clsx';
import { Filter, RefreshCw, Search, X } from 'lucide-react';
import { IconButton } from './Button.jsx';
import { Select } from './Field.jsx';
import { Tabs } from './Tabs.jsx';

/** Chip accents, reusing the product's status vocabulary rather than new colours. */
const SUMMARY_TONES = {
  idle: 'text-gray-400 dark:text-gray-500',
  ok: 'text-status-ok dark:text-status-ok-dk',
  warn: 'text-status-warn dark:text-status-warn-dk',
  danger: 'text-status-danger dark:text-status-danger-dk',
  info: 'text-brand-500',
};

export function ListCard({ className, children }) {
  return (
    <div
      className={clsx(
        'overflow-hidden rounded border border-gray-200 bg-white shadow-sm',
        'dark:border-gray-700 dark:bg-gray-800',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The top band: what the list is showing on the left, what you can do to it on
 * the right. Renders nothing at all when given nothing, so a plain list stays
 * a plain list.
 */
/**
 * Every control on a toolbar row is 28px tall with 12px type.
 *
 * Named rather than repeated, because the row's whole job is to look like one
 * object: three controls at 34, 30 and 28 pixels is invisible to describe and
 * impossible not to see. `h-7` matches the reference's own toolbar scale and
 * leaves the row shorter than the data it sits above, which is the right way
 * round — the list is the point, the controls are how you narrow it.
 */
const CONTROL = 'h-7 rounded-sm text-xs';
const CONTROL_BORDER =
  'border border-gray-300 bg-white focus:border-brand-400 focus:outline-none ' +
  'dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';

export function ListToolbar({
  tabs,
  activeTab,
  onTabChange,
  tabsLabel = 'Sections',
  panelId,
  onSearch,
  searchValue,
  searchPlaceholder = 'Search…',
  /**
   * Narrowing controls — `[{ key, label, value, options, onChange, defaultValue }]`.
   *
   * Rendered in the open rather than behind a funnel that has to be clicked
   * before you can see what is being excluded. A filter you cannot see is a
   * filter you forget you left on, and then the list is lying to you. The
   * funnel here is a marker for the group, not a disclosure.
   */
  filters,
  toolbar,
  actions,
  onRefresh,
  refreshing = false,
}) {
  const showTabs = tabs?.length > 0 && Boolean(onTabChange);
  const showFilters = filters?.length > 0;
  if (!showTabs && !onSearch && !showFilters && !toolbar && !actions && !onRefresh) return null;

  const isActive = (f) => String(f.value ?? '') !== String(f.defaultValue ?? '');
  const anyActive = showFilters && filters.some(isActive);

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-gray-200 px-2.5 py-1.5 dark:border-gray-700">
      {showTabs && (
        <Tabs
          inline
          tabs={tabs}
          value={activeTab}
          onChange={onTabChange}
          label={tabsLabel}
          panelId={panelId}
          className="min-w-0 flex-1"
        />
      )}

      {onSearch && (
        <div
          className={clsx(
            'relative min-w-0 sm:max-w-xs',
            // With tabs on the row the search is one of the right-hand
            // controls; without them it is the row's main element.
            showTabs ? 'ml-auto w-full sm:w-56' : 'flex-1',
          )}
        >
          <Search
            className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-gray-400 dark:text-gray-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchValue ?? ''}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className={clsx(
              'block w-full pl-7 pr-2 placeholder:text-gray-400',
              CONTROL,
              CONTROL_BORDER,
            )}
          />
        </div>
      )}

      {showFilters && (
        <div className="flex items-center gap-1.5">
          <Filter
            className={clsx(
              'size-3.5 shrink-0',
              anyActive ? 'text-brand-500' : 'text-gray-400 dark:text-gray-500',
            )}
            aria-hidden="true"
          />
          {filters.map((f) =>
            f.type === 'date' ? (
              <input
                key={f.key}
                type="date"
                aria-label={f.label}
                value={f.value ?? ''}
                onChange={(e) => f.onChange(e.target.value)}
                className={clsx(
                  CONTROL,
                  'border bg-white px-2 text-gray-800 outline-none',
                  'focus:border-brand-400 dark:bg-gray-800 dark:text-gray-100',
                  isActive(f)
                    ? 'border-brand-400 dark:border-brand-400'
                    : 'border-gray-300 dark:border-gray-600',
                )}
              />
            ) : (
              <Select
                key={f.key}
                toolbar
                aria-label={f.label}
                value={f.value ?? ''}
                onChange={(e) => f.onChange(e.target.value)}
                options={f.options}
                wrapperClassName={clsx(
                  'min-w-28',
                  isActive(f) && 'border-brand-400 dark:border-brand-400',
                )}
              />
            ),
          )}
          {anyActive && (
            <IconButton
              icon={X}
              label="Clear filters"
              variant="ghost"
              size="sm"
              onClick={() => filters.forEach((f) => f.onChange(f.defaultValue ?? ''))}
            />
          )}
        </div>
      )}

      {toolbar && <div className="flex items-center gap-2">{toolbar}</div>}

      <div className={clsx('flex items-center gap-1', !(showTabs && onSearch) && 'ml-auto')}>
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
  );
}

/**
 * The totals band — `[{ label, value, count, tone, icon }]`.
 *
 * The shape of the data before a single row is read, and which otherwise needs
 * a query the user has to think of. These are not filters; clicking one does
 * nothing, deliberately.
 */
export function ListSummary({ summary }) {
  if (!summary?.length) return null;

  return (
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
  );
}
