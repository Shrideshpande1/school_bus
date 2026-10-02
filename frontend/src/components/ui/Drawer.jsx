import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { X } from 'lucide-react';

import { IconButton } from './Button.jsx';

/**
 * Right-side drawer.
 *
 * The reference uses one of these wherever a record is created or edited, and
 * it suits this product better than a centred dialog: a drawer leaves the list
 * behind it visible, so an administrator editing a bus can still see the fleet
 * they are editing it against, and it has room for a long form without
 * becoming a scrolling box floating in the middle of the screen.
 *
 * Built on a portal rather than the native `<dialog>` the modals use. `<dialog>`
 * gives focus trapping and inertness for free, but it also centres itself in
 * the top layer and cannot be slid in from an edge without fighting the
 * browser's own positioning. So the three things `<dialog>` was providing are
 * implemented here deliberately:
 *
 *   - **Escape closes it.** Bound on the document, not the panel, so it works
 *     before anything inside has been focused.
 *   - **Focus moves in on open and back on close.** Without the second half,
 *     closing a drawer drops a keyboard user at the top of the page.
 *   - **The page behind does not scroll.** Counted, not a boolean, because
 *     drawers can stack and the last one to unmount must not unlock the page
 *     while another is still open.
 */
let openCount = 0;

const WIDTHS = {
  sm: 'sm:w-[28rem]',
  md: 'sm:w-[36rem]',
  lg: 'sm:w-[44rem]',
  xl: 'sm:w-[56rem]',
};

export function Drawer({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  headerActions,
  closeOnBackdrop = true,
  children,
}) {
  const panel = useRef(null);
  const returnFocusTo = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    returnFocusTo.current = document.activeElement;

    openCount += 1;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    // Focus the panel itself rather than guessing at the first control: a
    // drawer that opens with the cursor already in a field steals the keyboard
    // from someone who only wanted to read it.
    panel.current?.focus();

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openCount = Math.max(0, openCount - 1);
      if (openCount === 0) document.body.style.overflow = '';
      returnFocusTo.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div
        className="absolute inset-0 bg-slate-900/50"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />

      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={clsx(
          'absolute inset-y-0 right-0 flex w-full flex-col outline-none',
          'border-l border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-800',
          'motion-safe:animate-[slideInRight_0.2s_ease-out]',
          WIDTHS[size] ?? WIDTHS.md,
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
              {title}
            </h2>
            {description && (
              <p className="truncate text-xs text-gray-500 dark:text-gray-400">{description}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            <IconButton icon={X} label="Close" size="sm" onClick={onClose} />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>

        {/* Reference §11: actions right-aligned, cancel left of the primary. */}
        {footer && (
          <div className="flex shrink-0 justify-end gap-2 border-t border-gray-200 bg-gray-50/60 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/40">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default Drawer;
