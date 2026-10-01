import { forwardRef } from 'react';
import clsx from 'clsx';
import { Loader2 } from 'lucide-react';

/**
 * Button.
 *
 * Two details here are safety requirements rather than styling preferences.
 *
 * `size="crew"` is a 56px target. The crew interface is used one-handed on a
 * moving bus, and a 36px button that works fine on a desk is not usable there.
 *
 * `variant="danger"` is visually distinct from everything else because
 * docs/CODING_STANDARDS.md forbids putting a destructive action next to a common
 * one without making the difference obvious.
 */
const VARIANTS = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-900 shadow-sm',
  secondary: 'bg-white text-slate-800 ring-1 ring-slate-300 hover:bg-slate-50 active:bg-slate-100',
  ghost: 'text-slate-700 hover:bg-slate-100 active:bg-slate-200',
  danger: 'bg-status-danger text-white hover:bg-red-700 active:bg-red-800 shadow-sm',
  /** Reserved for the emergency action. Nothing else should look like this. */
  emergency: 'bg-status-danger text-white text-lg font-bold uppercase tracking-wide shadow-lg hover:bg-red-700 active:bg-red-800 ring-4 ring-red-200',
};

const SIZES = {
  sm: 'h-8 px-3 text-sm gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-6 text-base gap-2',
  /** Minimum comfortable target for use on a moving vehicle. */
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
        'inline-flex items-center justify-center rounded-lg font-medium transition-colors',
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
        'inline-flex items-center justify-center rounded-lg transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant] ?? VARIANTS.ghost,
        size === 'sm' ? 'size-8' : size === 'lg' ? 'size-12' : 'size-10',
        className,
      )}
      {...props}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
});

export default Button;
