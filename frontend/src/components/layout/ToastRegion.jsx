import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import clsx from 'clsx';
import { X, CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';
import { selectToasts, dismissToast } from '../../store/uiSlice.js';

const ICONS = { success: CheckCircle2, warning: AlertTriangle, error: XCircle, info: Info };
const STYLES = {
  success: 'bg-white dark:bg-gray-800 ring-green-200 text-green-900',
  warning: 'bg-white dark:bg-gray-800 ring-amber-200 text-amber-900',
  error: 'bg-white dark:bg-gray-800 ring-red-200 text-red-900',
  info: 'bg-white dark:bg-gray-800 ring-gray-200 dark:ring-gray-700 text-gray-900 dark:text-gray-100',
};
const ICON_COLORS = {
  success: 'text-status-ok',
  warning: 'text-status-warn',
  error: 'text-status-danger',
  info: 'text-brand-600',
};

function Toast({ toast }) {
  const dispatch = useDispatch();
  const Icon = ICONS[toast.variant] ?? Info;

  useEffect(() => {
    // An error stays until dismissed: it usually needs an action, and a message
    // that vanishes before it is read is worse than none.
    if (toast.variant === 'error' || !toast.timeoutMs) return undefined;

    const timer = setTimeout(() => dispatch(dismissToast(toast.id)), toast.timeoutMs);
    return () => clearTimeout(timer);
  }, [toast, dispatch]);

  return (
    <div
      className={clsx(
        'pointer-events-auto flex items-start gap-3 rounded-lg px-4 py-3 text-sm shadow-lg ring-1',
        STYLES[toast.variant] ?? STYLES.info,
      )}
    >
      <Icon className={clsx('mt-0.5 size-4 shrink-0', ICON_COLORS[toast.variant])} aria-hidden="true" />
      <p className="min-w-0 flex-1">{toast.message}</p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => dispatch(dismissToast(toast.id))}
        className="-m-1 shrink-0 rounded p-1 opacity-60 hover:opacity-100"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Toast region.
 *
 * `aria-live="polite"` so a screen reader announces a message without
 * interrupting whatever the user is doing. Positioned bottom-centre on phones,
 * where the crew's thumb already is, and bottom-right on wider screens.
 */
export function ToastRegion() {
  const toasts = useSelector(selectToasts);
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-96"
    >
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

export default ToastRegion;
