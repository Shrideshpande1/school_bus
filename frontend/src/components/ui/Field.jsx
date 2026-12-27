import { forwardRef, useId, useState } from 'react';
import clsx from 'clsx';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';

/**
 * Form controls.
 *
 * The notched label comes from the reference's `UI_GUIDELINES.md` §3: the label
 * sits on the border at the top-left of the field, never below it, never to the
 * right, and never replaced by placeholder text.
 *
 * It is a *static* notch rather than a true floating label that animates up
 * from inside the box. A label that only appears once you focus the field is a
 * label that is missing for everyone reading the form before they touch it,
 * which is the whole reason the guideline insists on having both a label and a
 * placeholder.
 *
 * Every control is wrapped by `Field`, which owns the label-to-input
 * association, the hint and the error. Doing it here rather than per form is
 * what stops a screen reader encountering an unlabelled box, and it means an
 * error is announced rather than only coloured red.
 *
 * The label's background has to match the surface behind it, because it is
 * painted over the border to cut the notch. Fields live on cards and in modals,
 * so that is white in light mode and `gray-800` in dark.
 */

/** The bordered box the control sits in. The notch is cut out of its top edge. */
const shellClasses = (hasError, disabled, extra) =>
  clsx(
    'group relative rounded-sm border transition-colors duration-200',
    hasError
      ? 'border-status-danger focus-within:border-status-danger'
      : 'border-gray-300 focus-within:border-brand-400 dark:border-gray-600 dark:focus-within:border-brand-400',
    disabled && 'opacity-50',
    extra,
  );

/**
 * The control itself draws no border of its own — the shell above owns it.
 *
 * `dense` is a parameter rather than a class appended by the caller because
 * Tailwind resolves a conflict like `py-1.5 py-0` by stylesheet order, not by
 * the order they appear in the string. Appending the override left the form
 * padding in place, and a 12px line inside 6px of padding in a 26px box clips
 * its own descenders.
 */
const controlClasses = (extra, { dense = false } = {}) =>
  clsx(
    'w-full rounded-sm bg-transparent px-2 outline-none',
    dense ? 'h-full py-0 text-xs' : 'py-1.5 text-sm',
    'text-gray-800 placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500',
    'disabled:cursor-not-allowed',
    extra,
  );

const labelClasses = (hasError) =>
  clsx(
    'absolute -top-2.5 left-3 z-10 px-1 text-xs font-medium tracking-tight',
    'bg-white transition-colors duration-200 dark:bg-gray-800',
    hasError
      ? 'text-status-danger'
      : 'text-gray-600 group-focus-within:text-brand-600 dark:text-gray-400 dark:group-focus-within:text-brand-400',
  );

/**
 * The shared wrapper: notch, hint and error.
 *
 * `children` is the bare control. Pass `bare` for a control that draws its own
 * box — a checkbox, say — so it is labelled without being boxed.
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  disabled,
  className,
  bare = false,
  children,
}) {
  const content = bare ? (
    children
  ) : (
    <div className={shellClasses(Boolean(error), disabled)}>
      {label && (
        <label htmlFor={htmlFor} className={labelClasses(Boolean(error))}>
          {label}
          {required && (
            <span className="ml-0.5 text-status-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      {children}
    </div>
  );

  return (
    <div className={clsx('w-full', label && !bare && 'pt-1', className)}>
      {content}

      {hint && !error && <p className="mt-1 px-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}

      {error && (
        // `role="alert"` so the message is announced when it appears.
        <p
          role="alert"
          className="mt-1 flex items-start gap-1 px-1 text-xs text-status-danger dark:text-status-danger-dk"
        >
          <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Text input. Pass `label` to get the whole field; pass nothing and you get a
 * bare input for custom layouts.
 */
export const Input = forwardRef(function Input(
  { label, hint, error, required, disabled, className, wrapperClassName, id, ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

  const control = (
    <input
      ref={ref}
      id={inputId}
      required={required}
      disabled={disabled}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={describedBy}
      className={controlClasses(className)}
      {...props}
    />
  );

  if (!label && !hint && !error) {
    // A bare input still needs its own border, since there is no shell.
    return (
      <div className={shellClasses(false, disabled, wrapperClassName)}>{control}</div>
    );
  }

  return (
    <Field
      label={label}
      htmlFor={inputId}
      hint={hint}
      error={error}
      required={required}
      disabled={disabled}
      className={wrapperClassName}
    >
      {control}
    </Field>
  );
});

/**
 * Password input with a reveal toggle.
 *
 * Typing a password you cannot see is the main reason people fail to sign in on
 * a phone, where the keyboard is small and the character preview is gone in a
 * moment. The toggle starts hidden, so nothing is revealed until it is asked
 * for, and it is a `button` rather than a checkbox so it stays out of the tab
 * order's way as a single stop with a spoken label.
 *
 * `autoComplete` is left to the caller: a sign-in field is `current-password`
 * and a change-password field is `new-password`, and a manager that is told the
 * wrong one fills the wrong box.
 */
export const PasswordInput = forwardRef(function PasswordInput(
  { label, hint, error, required, disabled, className, wrapperClassName, id, ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [revealed, setRevealed] = useState(false);
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

  return (
    <Field
      label={label}
      htmlFor={inputId}
      hint={hint}
      error={error}
      required={required}
      disabled={disabled}
      className={wrapperClassName}
    >
      <input
        ref={ref}
        id={inputId}
        // A revealed password must not be offered to autocorrect or dictation.
        type={revealed ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required={required}
        disabled={disabled}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={controlClasses(clsx('pr-9', className))}
        {...props}
      />
      <button
        type="button"
        // Big enough to hit with a thumb, and it sits inside the field's border.
        className={clsx(
          'absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-sm',
          'text-gray-400 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2',
          'focus-visible:ring-brand-400 dark:text-gray-500 dark:hover:text-gray-300',
          disabled && 'pointer-events-none',
        )}
        onClick={() => setRevealed((v) => !v)}
        // The control is the input; this only changes how it is drawn.
        tabIndex={disabled ? -1 : 0}
        aria-controls={inputId}
        aria-pressed={revealed}
        aria-label={revealed ? 'Hide password' : 'Show password'}
        title={revealed ? 'Hide password' : 'Show password'}
      >
        {revealed ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </button>
    </Field>
  );
});

export const Select = forwardRef(function Select(
  {
    label,
    hint,
    error,
    required,
    disabled,
    options = [],
    placeholder,
    className,
    wrapperClassName,
    id,
    children,
    /**
     * Sit on a table's toolbar rather than in a form.
     *
     * A form control is sized for comfort; a toolbar control is sized to match
     * the search box and the buttons beside it. Left at its form height this
     * stood 4px taller than everything else on the row, which is exactly the
     * kind of difference that is invisible to describe and obvious to look at.
     */
    toolbar = false,
    ...props
  },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  const control = (
    <select
      ref={ref}
      id={selectId}
      required={required}
      disabled={disabled}
      aria-invalid={error ? 'true' : undefined}
      // `appearance-none` would lose the native chevron; keeping it means the
      // control reads as a select on every platform without us drawing one.
      className={controlClasses(clsx('pr-7', className), { dense: toolbar })}
      {...props}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {children}
    </select>
  );

  if (!label && !hint && !error) {
    return (
      <div
        className={shellClasses(
          false,
          disabled,
          clsx(toolbar && 'h-7 bg-white dark:bg-gray-800', wrapperClassName),
        )}
      >
        {control}
      </div>
    );
  }

  return (
    <Field
      label={label}
      htmlFor={selectId}
      hint={hint}
      error={error}
      required={required}
      disabled={disabled}
      className={wrapperClassName}
    >
      {control}
    </Field>
  );
});

export const Textarea = forwardRef(function Textarea(
  { label, hint, error, required, disabled, rows = 4, className, wrapperClassName, id, ...props },
  ref,
) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;

  return (
    <Field
      label={label}
      htmlFor={textareaId}
      hint={hint}
      error={error}
      required={required}
      disabled={disabled}
      className={wrapperClassName}
    >
      <textarea
        ref={ref}
        id={textareaId}
        rows={rows}
        required={required}
        disabled={disabled}
        aria-invalid={error ? 'true' : undefined}
        className={controlClasses(clsx('resize-y', className))}
        {...props}
      />
    </Field>
  );
});

export const Checkbox = forwardRef(function Checkbox({ label, hint, id, className, ...props }, ref) {
  const generatedId = useId();
  const boxId = id ?? generatedId;

  return (
    <div className={clsx('flex items-start gap-2.5', className)}>
      <input
        ref={ref}
        id={boxId}
        type="checkbox"
        className="mt-0.5 size-4 rounded-sm border-gray-300 text-brand-500 focus:ring-brand-400 dark:border-gray-600 dark:bg-gray-700"
        {...props}
      />
      <div className="min-w-0">
        <label htmlFor={boxId} className="block text-sm text-gray-700 dark:text-gray-200">
          {label}
        </label>
        {hint && <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      </div>
    </div>
  );
});

export default Input;
