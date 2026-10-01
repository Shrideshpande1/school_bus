import clsx from 'clsx';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  XCircle,
  Inbox,
} from 'lucide-react';

/**
 * Loading, empty, error and status presentation.
 *
 * docs/CODING_STANDARDS.md requires every screen to handle loading, error and
 * empty states. These exist so doing that is less work than skipping it.
 *
 * Every status here pairs its colour with a label and an icon. A parent
 * checking whether their child boarded must not have to distinguish amber from
 * green, and roughly one man in twelve cannot.
 */

export function Spinner({ size = 'md', label = 'Loading', className }) {
  const sizes = { sm: 'size-4', md: 'size-6', lg: 'size-10' };
  return (
    <span role="status" className={clsx('inline-flex items-center gap-2', className)}>
      <Loader2 className={clsx('animate-spin text-brand-600', sizes[size])} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Full-area loading state, for a panel or page that has nothing to show yet. */
export function LoadingState({ label = 'Loading…', className }) {
  return (
    <div className={clsx('flex flex-col items-center justify-center gap-3 py-12 text-slate-500', className)}>
      <Spinner size="lg" label={label} />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }) {
  return (
    <div className={clsx('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      <div className="rounded-full bg-slate-100 p-3">
        <Icon className="size-6 text-slate-400" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="font-medium text-slate-900">{title}</p>
        {description && <p className="max-w-sm text-sm text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

const ALERT_STYLES = {
  info: { wrap: 'bg-brand-50 text-brand-900 ring-brand-200', icon: Info, iconColor: 'text-brand-600' },
  success: { wrap: 'bg-status-ok-bg text-green-900 ring-green-200', icon: CheckCircle2, iconColor: 'text-status-ok' },
  warning: { wrap: 'bg-status-warn-bg text-amber-900 ring-amber-200', icon: AlertTriangle, iconColor: 'text-status-warn' },
  error: { wrap: 'bg-status-danger-bg text-red-900 ring-red-200', icon: XCircle, iconColor: 'text-status-danger' },
};

/**
 * Inline message.
 *
 * `correlationId` is rendered for errors so a user reporting a problem can quote
 * it and support can find the exact request in the error log.
 */
export function Alert({ variant = 'info', title, children, correlationId, className, action }) {
  const style = ALERT_STYLES[variant] ?? ALERT_STYLES.info;
  const Icon = style.icon;

  return (
    <div
      // Errors and warnings interrupt; informational messages wait their turn.
      role={variant === 'error' ? 'alert' : 'status'}
      className={clsx('flex gap-3 rounded-lg px-4 py-3 text-sm ring-1 ring-inset', style.wrap, className)}
    >
      <Icon className={clsx('mt-0.5 size-4 shrink-0', style.iconColor)} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="text-sm/relaxed">{children}</div>}
        {correlationId && (
          <p className="pt-1 font-mono text-xs opacity-70">Reference: {correlationId}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** Renders the normalized API error shape from `api/client.js`. */
export function ErrorState({ error, onRetry, className }) {
  if (!error) return null;

  return (
    <Alert
      variant="error"
      title="Something went wrong"
      correlationId={error.correlationId}
      className={className}
      action={
        onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md px-2 py-1 text-xs font-medium underline underline-offset-2 hover:bg-red-100"
          >
            Retry
          </button>
        )
      }
    >
      {error.message}
    </Alert>
  );
}

/* -------------------------------------------------------------------------- */
/* Status                                                                     */
/* -------------------------------------------------------------------------- */

const TONES = {
  ok: 'bg-status-ok-bg text-green-800 ring-green-200',
  warn: 'bg-status-warn-bg text-amber-800 ring-amber-200',
  danger: 'bg-status-danger-bg text-red-800 ring-red-200',
  idle: 'bg-status-idle-bg text-slate-700 ring-slate-200',
  info: 'bg-brand-50 text-brand-800 ring-brand-200',
};

export function Badge({ tone = 'idle', children, className, dot = false }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
        TONES[tone] ?? TONES.idle,
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  );
}

/**
 * Maps a domain status to a tone and a human label.
 *
 * Centralised so `IN_TRANSIT` reads as "On route" everywhere, rather than as
 * raw enum text on one screen and prose on another.
 */
const STATUS_MAP = {
  // Trip
  SCHEDULED: ['idle', 'Scheduled'],
  TRIP_READY: ['info', 'Ready'],
  IN_TRANSIT: ['ok', 'On route'],
  DELAYED: ['warn', 'Delayed'],
  ROUTE_DEVIATION: ['warn', 'Off route'],
  BREAKDOWN: ['danger', 'Breakdown'],
  EMERGENCY: ['danger', 'Emergency'],
  COMPLETED: ['idle', 'Completed'],
  CANCELLED: ['idle', 'Cancelled'],

  // Bus
  AVAILABLE: ['ok', 'Available'],
  ASSIGNED: ['info', 'Assigned'],
  MAINTENANCE: ['warn', 'Maintenance'],
  RETIRED: ['idle', 'Retired'],

  // Student on a trip
  EXPECTED: ['idle', 'Expected'],
  ONBOARD: ['ok', 'On board'],
  OFFBOARD: ['info', 'Dropped off'],
  ABSENT: ['warn', 'Absent'],
  NOT_TRAVELLING: ['idle', 'Not travelling'],

  // GPS
  OK: ['ok', 'Live'],
  POOR_ACCURACY: ['warn', 'Weak signal'],
  STALE_WARNING: ['warn', 'Signal delayed'],
  STALE_ALERT: ['danger', 'Signal lost'],
  STALE_CRITICAL: ['danger', 'Signal lost'],
  OFFLINE: ['idle', 'Offline'],

  // Account
  ACTIVE: ['ok', 'Active'],
  INACTIVE: ['idle', 'Inactive'],
  SUSPENDED: ['danger', 'Suspended'],
  TRIAL: ['info', 'Trial'],
  PENDING_INVITE: ['warn', 'Invited'],
};

export function StatusBadge({ status, className }) {
  const [tone, label] = STATUS_MAP[status] ?? ['idle', formatFallback(status)];
  return (
    <Badge tone={tone} dot className={className}>
      {label}
    </Badge>
  );
}

/** Unknown status: show it readably rather than crashing or hiding it. */
const formatFallback = (status) =>
  String(status ?? 'Unknown')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

export { STATUS_MAP };
