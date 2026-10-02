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
 */
export function Tabs({ tabs, value, onChange, label = 'Sections', panelId, className }) {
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
        'flex gap-1 overflow-x-auto border-b border-slate-200 pb-px',
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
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
              'shrink-0 whitespace-nowrap rounded-t-lg px-3 py-2 text-sm font-medium transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600',
              selected
                ? 'border-b-2 border-brand-600 text-brand-700'
                : 'border-b-2 border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span
                className={clsx(
                  'ml-2 rounded-full px-1.5 py-0.5 text-xs tabular-nums',
                  selected ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-500',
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
