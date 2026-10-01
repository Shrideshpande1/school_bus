import clsx from 'clsx';

/** Surfaces: the panel every list, form and summary sits on. */
export function Card({ className, children, as: Tag = 'div', ...props }) {
  return (
    <Tag
      className={clsx('rounded-card bg-white shadow-sm ring-1 ring-slate-200', className)}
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
        'flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4',
        className,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        {title && <h2 className="truncate text-base font-semibold text-slate-900">{title}</h2>}
        {description && <p className="text-sm text-slate-500">{description}</p>}
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export const CardBody = ({ className, children }) => (
  <div className={clsx('px-5 py-4', className)}>{children}</div>
);

export const CardFooter = ({ className, children }) => (
  <div className={clsx('border-t border-slate-200 bg-slate-50/60 px-5 py-3', className)}>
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
    idle: 'text-slate-900',
    ok: 'text-status-ok',
    warn: 'text-status-warn',
    danger: 'text-status-danger',
    info: 'text-brand-700',
  };

  return (
    <Card className={clsx('p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="truncate text-sm font-medium text-slate-500">{label}</p>
          <p className={clsx('text-2xl font-semibold tabular-nums', tones[effectiveTone])}>
            {value}
          </p>
          {hint && <p className="text-xs text-slate-400">{hint}</p>}
        </div>
        {Icon && (
          <div className="rounded-lg bg-slate-50 p-2">
            <Icon className="size-5 text-slate-400" aria-hidden="true" />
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
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900">{children ?? <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

export const PageHeader = ({ title, description, action, className, children }) => (
  <div className={clsx('flex flex-wrap items-start justify-between gap-4', className)}>
    <div className="min-w-0 space-y-1">
      <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">{title}</h1>
      {description && <p className="text-sm text-slate-500">{description}</p>}
      {children}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export default Card;
