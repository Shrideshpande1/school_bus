import { forwardRef } from 'react';
import clsx from 'clsx';
import { Loader2 } from 'lucide-react';

/**
 * Button.
 *
 * The variant set follows the reference's `UI_GUIDELINES.md` §9 — one `primary`
 * per form or modal, `cancel` always to its left, `danger` behind a
 * confirmation.
 *
 * Two details are safety requirements rather than styling preferences, and
 * neither follows the reference's compact scale.
 *
 * `size="crew"` is a 56px target. The crew interface is used one-handed on a
 * moving bus, and a 32px button that works fine on a desk is not usable there.
 *
 * `variant="emergency"` is visually unlike anything else in the product because
 * docs/CODING_STANDARDS.md forbids putting a destructive action next to a common
 * one without making the difference obvious.
 */
const VARIANTS = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 active:bg-brand-700 shadow-sm',
  secondary:
    'bg-gray-100 text-gray-700 border border-gray-300 hover:bg-gray-200 ' +
    'dark:bg-gray-700 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-600',
  /** The dismissal half of a pair. Always sits left of the primary action. */
  cancel:
    'bg-white text-gray-600 border border-gray-300 hover:bg-gray-100 ' +
    'dark:bg-gray-700 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-600',
  outline:
    'border border-brand-500 text-brand-600 hover:bg-brand-50 ' +
    'dark:border-brand-400 dark:text-brand-400 dark:hover:bg-brand-900/20',
  ghost: 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700',
  danger: 'bg-status-danger text-white hover:bg-red-700 active:bg-red-800 shadow-sm',
  success: 'bg-status-ok text-white hover:bg-green-700 active:bg-green-800 shadow-sm',
  /** Reserved for the emergency action. Nothing else should look like this. */
  emergency:
    'bg-status-danger text-white text-lg font-bold uppercase tracking-wide shadow-lg ' +
    'hover:bg-red-700 active:bg-red-800 ring-4 ring-red-200 dark:ring-red-900',
};

const SIZES = {
  sm: 'h-7 px-3 text-xs gap-1.5',
  md: 'h-8 px-4 text-sm gap-2',
  lg: 'h-10 px-5 text-sm gap-2',
  /** Minimum comfortable target for use on a moving vehicle. Not compacted. */
  crew: 'min-h-14 px-6 text-base gap-2.5 w-full',
};

export const Button = forwardRef(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled = false,
    icon: Icon,
    iconRight: IconRight,
    className,
    children,
    type = 'button',
    ...props
  },
  ref,
) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      // Screen readers need to know the control is busy, not just visually spinning.
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex items-center justify-center rounded font-medium transition-colors duration-200',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant] ?? VARIANTS.primary,
        SIZES[size] ?? SIZES.md,
        className,
      )}
      {...props}
    >
      {loading ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />
      )}
      {children}
      {IconRight && !loading && <IconRight className="size-4 shrink-0" aria-hidden="true" />}
    </button>
  );
});

/** Icon-only button. `label` is required: it becomes the accessible name. */
export const IconButton = forwardRef(function IconButton(
  { icon: Icon, label, variant = 'ghost', size = 'md', className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={clsx(
        'inline-flex items-center justify-center rounded transition-colors duration-200',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant] ?? VARIANTS.ghost,
        size === 'sm' ? 'size-7' : size === 'lg' ? 'size-10' : 'size-8',
        className,
      )}
      {...props}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
});

export default Button;
