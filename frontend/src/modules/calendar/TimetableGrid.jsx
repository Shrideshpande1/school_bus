import clsx from 'clsx';

import { WEEKDAYS } from './calendarLook.js';

/**
 * One class's week.
 *
 * A grid on a wide screen and a day-by-day list on a narrow one, rather than
 * a grid that scrolls sideways. A parent checking tomorrow's subjects on a
 * phone is reading one column; making them pan across six to find it would be
 * a table pretending to be a timetable.
 *
 * Only the days that have periods are shown. A school with no Saturday
 * teaching should not be given an empty Saturday to look at.
 */
export function TimetableGrid({ periods = [], className }) {
  const byDay = new Map();
  for (const period of periods) {
    if (!byDay.has(period.day)) byDay.set(period.day, []);
    byDay.get(period.day).push(period);
  }

  const days = WEEKDAYS.filter((d) => byDay.has(d.value));

  if (days.length === 0) {
    return (
      <p className={clsx('text-sm text-gray-500 dark:text-gray-400', className)}>
        No periods in this timetable.
      </p>
    );
  }

  return (
    <div className={className}>
      {/* Narrow: one block per day. */}
      <div className="space-y-4 lg:hidden">
        {days.map((day) => (
          <section key={day.value}>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {day.label}
            </h4>
            <ul className="space-y-1">
              {byDay.get(day.value).map((period) => (
                <li key={`${period.day}-${period.order}`}>
                  <PeriodRow period={period} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {/* Wide: the week side by side. */}
      <div className="hidden gap-3 lg:grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((day) => (
          <section key={day.value} className="min-w-0 space-y-1">
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {day.short}
            </h4>
            {byDay.get(day.value).map((period) => (
              <PeriodRow key={`${period.day}-${period.order}`} period={period} stacked />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function PeriodRow({ period, stacked = false }) {
  return (
    <div
      className={clsx(
        'rounded border-l-2 px-2.5 py-1.5',
        period.isBreak
          ? 'border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800/60'
          : 'border-brand-400 bg-brand-50/50 dark:border-brand-500 dark:bg-brand-900/20',
      )}
    >
      <div className={clsx('flex gap-2', stacked ? 'flex-col' : 'items-baseline justify-between')}>
        <span
          className={clsx(
            'truncate text-sm',
            period.isBreak
              ? 'text-gray-600 dark:text-gray-300'
              : 'font-medium text-gray-900 dark:text-gray-100',
          )}
        >
          {period.subject}
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-gray-400">
          {period.startTime}–{period.endTime}
        </span>
      </div>

      {(period.teacherName || period.room) && (
        <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
          {[period.teacherName, period.room].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}

export default TimetableGrid;
