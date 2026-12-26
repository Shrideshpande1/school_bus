import { format } from 'date-fns';
import clsx from 'clsx';

/**
 * The torn-off calendar page a date is easiest to read as.
 *
 * Its own file rather than an export of the office's calendar screen, because
 * the parent's screen uses it too and importing it from there would pull the
 * whole administration page — drawers, class lists and all — into a parent's
 * phone download. The router splits screens per route precisely to avoid that.
 */
export function DateBlock({ date, className }) {
  const d = new Date(date);
  const past = d < new Date(new Date().setHours(0, 0, 0, 0));

  return (
    <div
      className={clsx(
        'grid size-11 shrink-0 place-items-center rounded-lg border text-center leading-none',
        past
          ? 'border-gray-200 bg-gray-50 text-gray-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-500'
          : 'border-gray-200 bg-white text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100',
        className,
      )}
    >
      <span>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {format(d, 'MMM')}
        </span>
        <span className="block text-base font-bold tabular-nums">{format(d, 'd')}</span>
      </span>
    </div>
  );
}

export default DateBlock;
