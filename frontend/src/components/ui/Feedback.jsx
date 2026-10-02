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
    <div
      className={clsx(
        'flex flex-col items-center justify-center gap-3 py-12 text-gray-500 dark:text-gray-400',
        className,
      )}
    >
      <Spinner size="lg" label={label} />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }) {
  return (
    <div className={clsx('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      <div className="rounded-sm bg-gray-100 p-3 dark:bg-gray-700">
        <Icon className="size-6 text-gray-400" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="font-medium text-gray-900 dark:text-gray-100">{title}</p>
        {description && (
          <p className="max-w-sm text-sm text-gray-500 dark:text-gray-400">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

const ALERT_STYLES = {
  info: {
    wrap: 'bg-brand-50 text-brand-900 border-brand-200 dark:bg-brand-900/20 dark:text-brand-100 dark:border-brand-800',
    icon: Info,
    iconColor: 'text-brand-600 dark:text-brand-400',
  },
  success: {
    wrap: 'bg-status-ok-bg text-green-900 border-green-200 dark:bg-status-ok-bg-dk dark:text-green-100 dark:border-green-900',
    icon: CheckCircle2,
    iconColor: 'text-status-ok dark:text-status-ok-dk',
  },
  warning: {
    wrap: 'bg-status-warn-bg text-amber-900 border-amber-200 dark:bg-status-warn-bg-dk dark:text-amber-100 dark:border-amber-900',
    icon: AlertTriangle,
    iconColor: 'text-status-warn dark:text-status-warn-dk',
  },
  error: {
    wrap: 'bg-status-danger-bg text-red-900 border-red-200 dark:bg-status-danger-bg-dk dark:text-red-100 dark:border-red-900',
    icon: XCircle,
    iconColor: 'text-status-danger dark:text-status-danger-dk',
  },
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
      className={clsx('flex gap-3 rounded border px-4 py-3 text-sm', style.wrap, className)}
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
            className="rounded-sm px-2 py-1 text-xs font-medium underline underline-offset-2 hover:bg-red-100 dark:hover:bg-red-900/40"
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
  ok: 'bg-status-ok-bg text-green-800 border-green-200 dark:bg-status-ok-bg-dk dark:text-green-200 dark:border-green-900',
  warn: 'bg-status-warn-bg text-amber-800 border-amber-200 dark:bg-status-warn-bg-dk dark:text-amber-200 dark:border-amber-900',
  danger: 'bg-status-danger-bg text-red-800 border-red-200 dark:bg-status-danger-bg-dk dark:text-red-200 dark:border-red-900',
  idle: 'bg-status-idle-bg text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 dark:bg-status-idle-bg-dk dark:text-gray-200 dark:border-gray-700',
  info: 'bg-brand-50 text-brand-800 border-brand-200 dark:bg-brand-900/30 dark:text-brand-200 dark:border-brand-800',
};

/**
 * Status chip.
 *
 * `rounded-sm`, not a pill — reference §8. The dot is the exception: it is a
 * dot, and a squared one would read as a bullet.
 */
export function Badge({ tone = 'idle', children, className, dot = false }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs font-medium',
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
