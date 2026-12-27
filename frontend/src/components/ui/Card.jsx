import clsx from 'clsx';

/**
 * Surfaces: the panel every list, form and summary sits on.
 *
 * The reference's `.card` — `bg-white rounded shadow-sm border border-gray-200`
 * with a `gray-800` dark counterpart. A border rather than a ring, because the
 * notched field labels are painted on this surface and a ring sits outside the
 * box where the notch expects an edge.
 */
export function Card({ className, children, as: Tag = 'div', ...props }) {
  return (
    <Tag
      className={clsx(
        'rounded border border-gray-200 bg-white shadow-sm',
        'dark:border-gray-700 dark:bg-gray-800',
        className,
      )}
      {...props}
    >
      {children}
    </Tag>
  );
}

export function CardHeader({ title, description, action, className, children }) {
  return (
    <div
      className={clsx(
        'flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-4 py-3',
        'dark:border-gray-700',
        className,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        {title && (
          <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
        )}
        {description && <p className="text-xs text-gray-500 dark:text-gray-400">{description}</p>}
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/*
 * The rest is passed through — `id`, `hidden`, `aria-*`. `Card` has always
 * done this; the body not doing it meant any caller that needed to point an
 * `aria-controls` at it, or collapse it, had to abandon the kit and hand-roll
 * the padding.
 */
export const CardBody = ({ className, children, ...props }) => (
  <div className={clsx('px-4 py-4', className)} {...props}>
    {children}
  </div>
);

export const CardFooter = ({ className, children }) => (
  <div
    className={clsx(
      'border-t border-gray-200 bg-gray-50/60 px-4 py-3',
      'dark:border-gray-700 dark:bg-gray-900/40',
      className,
    )}
  >
    {children}
  </div>
);

/**
 * Dashboard metric tile.
 *
 * `tone` exists so a count that represents a problem — buses in breakdown,
 * unresolved emergencies — looks different from a count that is merely
 * information. A zero is always shown in the neutral tone, because "0
 * emergencies" is good news and should not be rendered in red.
 */
export function StatCard({ label, value, tone = 'idle', icon: Icon, hint, className }) {
  const effectiveTone = value === 0 || value === '0' ? 'idle' : tone;

  const tones = {
    idle: 'text-gray-900 dark:text-gray-100',
    ok: 'text-status-ok dark:text-status-ok-dk',
    warn: 'text-status-warn dark:text-status-warn-dk',
    danger: 'text-status-danger dark:text-status-danger-dk',
    info: 'text-brand-600 dark:text-brand-400',
  };

  /** The icon chip picks up the tone too, so the tile reads at a glance. */
  const chips = {
    idle: 'bg-gray-50 text-gray-400 dark:bg-gray-700 dark:text-gray-400',
    ok: 'bg-status-ok-bg text-status-ok dark:bg-status-ok-bg-dk dark:text-status-ok-dk',
    warn: 'bg-status-warn-bg text-status-warn dark:bg-status-warn-bg-dk dark:text-status-warn-dk',
    danger: 'bg-status-danger-bg text-status-danger dark:bg-status-danger-bg-dk dark:text-status-danger-dk',
    info: 'bg-brand-50 text-brand-600 dark:bg-brand-900/30 dark:text-brand-400',
  };

  return (
    <Card className={clsx('p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {/* Sentence case, like the table heads: a label that shouts competes
              with the number it is labelling. */}
          <p className="truncate text-xs font-medium text-gray-500 dark:text-gray-400">
            {label}
          </p>
          <p className={clsx('text-2xl font-semibold tabular-nums', tones[effectiveTone])}>
            {value}
          </p>
          {hint && <p className="text-xs text-gray-400 dark:text-gray-500">{hint}</p>}
        </div>
        {Icon && (
          <div className={clsx('rounded-sm p-2', chips[effectiveTone])}>
            <Icon className="size-5" aria-hidden="true" />
          </div>
        )}
      </div>
    </Card>
  );
}

/** Label-and-value pair, for detail panels. */
export function DescriptionItem({ label, children, className }) {
  return (
    <div className={clsx('space-y-0.5', className)}>
      <dt className="text-xs font-medium text-gray-500 dark:text-gray-400">
        {label}
      </dt>
      {/* Reference §4: an empty value is an em dash, never a blank cell. */}
      <dd className="text-sm text-gray-900 dark:text-gray-100">
        {children ?? <span className="text-gray-400 dark:text-gray-500">—</span>}
      </dd>
    </div>
  );
}

export const PageHeader = ({ title, description, action, className, children }) => (
  <div className={clsx('flex flex-wrap items-start justify-between gap-4', className)}>
    <div className="min-w-0 space-y-1">
      <h1 className="text-lg font-semibold text-gray-900 sm:text-xl dark:text-gray-100">{title}</h1>
      {description && <p className="text-sm text-gray-500 dark:text-gray-400">{description}</p>}
      {children}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export default Card;
