import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import { X, AlertTriangle } from 'lucide-react';
import { Button, IconButton } from './Button.jsx';

/**
 * Modal dialog, built on the native `<dialog>` element.
 *
 * Using the platform element rather than a div gets focus trapping, the top
 * layer, inertness of the page behind, and Escape handling from the browser —
 * all of which are easy to implement badly by hand and are exactly what makes a
 * dialog usable with a keyboard or a screen reader.
 */
export function Modal({ open, onClose, title, description, children, footer, size = 'md', closeOnBackdrop = true }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;

    // Fires for Escape as well as a programmatic close, so state stays in sync.
    const handleClose = () => onClose?.();
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  const sizes = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };

  /**
   * A click whose target is the dialog itself landed on the backdrop: the
   * content sits in a child element, so anything inside reports that child.
   */
  const handleBackdrop = (event) => {
    if (closeOnBackdrop && event.target === ref.current) onClose?.();
  };

  return (
    <dialog
      ref={ref}
      onClick={handleBackdrop}
      aria-labelledby={title ? 'modal-title' : undefined}
      className={clsx(
        // `m-auto` is what centres a native modal dialog. The browser's own
        // stylesheet sets it, but Tailwind's preflight resets every margin to
        // zero, which pins the dialog to the top-left corner.
        'm-auto w-[calc(100vw-2rem)] rounded p-0 shadow-xl backdrop:bg-gray-900/50',
        'bg-white text-gray-900 dark:bg-gray-800 dark:text-gray-100',
        'open:flex open:flex-col max-h-[85vh]',
        sizes[size] ?? sizes.md,
      )}
    >
      <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
        <div className="min-w-0 space-y-0.5">
          {title && (
            <h2 id="modal-title" className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {title}
            </h2>
          )}
          {description && <p className="text-xs text-gray-500 dark:text-gray-400">{description}</p>}
        </div>
        <IconButton icon={X} label="Close" onClick={() => onClose?.()} size="sm" />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>

      {/* Reference §11: footer buttons right-aligned, cancel to the left of the primary. */}
      {footer && (
        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50/60 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/40">
          {footer}
        </div>
      )}
    </dialog>
  );
}

/**
 * Confirmation for an action that is hard to undo.
 *
 * `requirePhrase` asks the user to type a specific word before the action
 * unlocks. Reserved for the genuinely irreversible — completing a trip with a
 * student unaccounted for, revoking a device mid-route — because a confirmation
 * everyone clicks through protects nobody.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  requirePhrase,
  children,
}) {
  const inputRef = useRef(null);
  const typed = useRef('');

  const handleConfirm = () => {
    if (requirePhrase && typed.current.trim() !== requirePhrase) return;
    onConfirm?.();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      closeOnBackdrop={!loading}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={variant} onClick={handleConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex gap-3">
        {variant === 'danger' && (
          <div className="shrink-0 rounded-sm bg-status-danger-bg p-2 dark:bg-status-danger-bg-dk">
            <AlertTriangle className="size-5 text-status-danger dark:text-status-danger-dk" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-3">
          {message && <p className="text-sm text-gray-600 dark:text-gray-300">{message}</p>}
          {children}
          {requirePhrase && (
            <div className="space-y-1.5">
              <label htmlFor="confirm-phrase" className="block text-sm text-gray-700 dark:text-gray-200">
                Type <span className="font-mono font-semibold">{requirePhrase}</span> to continue
              </label>
              <input
                id="confirm-phrase"
                ref={inputRef}
                autoComplete="off"
                onChange={(e) => {
                  typed.current = e.target.value;
                }}
                className="block w-full rounded-sm border border-gray-300 px-2 py-1.5 text-sm focus:border-brand-400 focus:outline-none dark:border-gray-600 dark:bg-gray-700"
              />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default Modal;
