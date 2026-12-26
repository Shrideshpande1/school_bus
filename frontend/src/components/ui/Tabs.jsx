/**
 * A tab strip.
 *
 * Screens that group several directories — people, platform — use this rather
 * than one route per collection, because the grouping is how the work is
 * thought about, not how it is stored.
 *
 * Implemented against the WAI-ARIA tabs pattern: arrow keys move between tabs,
 * only the selected tab is in the tab order, and the panel is labelled by its
 * tab. Screens render their own panel and pass `panelId` so that link holds.
 *
 * It scrolls horizontally on a narrow screen rather than wrapping, so the first
 * tab stays where the eye expects it.
 */
import { useRef } from 'react';
import clsx from 'clsx';

/**
 * @param {object} props
 * @param {Array<{value:string,label:string,count?:number}>} props.tabs
 * @param {string} props.value
 * @param {(value:string) => void} props.onChange
 * @param {string} [props.label]   accessible name for the strip
 * @param {string} [props.panelId] id of the panel these tabs control
 * @param {boolean} [props.inline] sit inside a table's toolbar band rather than
 *   standing alone above it — see `DataTable`'s `tabs` prop
 */
export function Tabs({
  tabs,
  value,
  onChange,
  label = 'Sections',
  panelId,
  inline = false,
  className,
}) {
  const strip = useRef(null);

  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' }[event.key];
    if (!step) return;
    event.preventDefault();

    const index = tabs.findIndex((tab) => tab.value === value);
    const next =
      step === 'first'
        ? 0
        : step === 'last'
          ? tabs.length - 1
          : // Wraps, which is what the pattern specifies and what people expect.
            (index + step + tabs.length) % tabs.length;

    onChange(tabs[next].value);
    strip.current?.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={strip}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={clsx(
        'flex gap-1 overflow-x-auto',
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        inline
          ? // The band it sits in already draws the rule. `self-stretch` plus
            // the negative margin makes each tab span the band's full height,
            // so the selected one's underline lands exactly on that rule and
            // reads as joined to the rows below rather than floating above it.
            '-my-1.5 self-stretch items-stretch'
          : 'border-b border-gray-200 pb-px dark:border-gray-700',
        className,
      )}
    >
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            id={`tab-${tab.value}`}
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.value)}
            className={clsx(
              'shrink-0 whitespace-nowrap rounded-t-sm px-2.5 py-1.5 text-sm font-medium transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400',
              selected
                ? 'border-b-2 border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-b-2 border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100',
            )}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span
                className={clsx(
                  'ml-2 rounded-sm px-1.5 py-0.5 text-xs tabular-nums',
                  selected
                    ? 'bg-brand-50 text-brand-600 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default Tabs;
