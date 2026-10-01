import { forwardRef, useId } from 'react';
import clsx from 'clsx';
import { AlertCircle } from 'lucide-react';

/**
 * Form controls.
 *
 * Every control is wrapped by `Field`, which owns the label-to-input
 * association, the hint and the error. Doing it here rather than per form is
 * what stops a screen reader encountering an unlabelled box, and it means an
 * error is announced rather than only coloured red.
 */

export function Field({ label, htmlFor, hint, error, required, className, children }) {
  return (
    <div className={clsx('space-y-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700">
          {label}
          {required && (
            <span className="ml-0.5 text-status-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      {children}

      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}

      {error && (
        // `role="alert"` so the message is announced when it appears.
        <p role="alert" className="flex items-start gap-1 text-xs text-status-danger">
          <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

const controlClasses = (hasError, extra) =>
  clsx(
    'block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900',
    'placeholder:text-slate-400',
    'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500',
    hasError
      ? 'border-status-danger focus:border-status-danger focus:ring-1 focus:ring-status-danger'
      : 'border-slate-300 focus:border-brand-600 focus:ring-1 focus:ring-brand-600',
    extra,
  );

/**
 * Text input. Pass `label` to get the whole field; pass nothing and you get a
 * bare input for custom layouts.
 */
export const Input = forwardRef(function Input(
  { label, hint, error, required, className, wrapperClassName, id, ...props },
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
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={describedBy}
      className={controlClasses(Boolean(error), className)}
      {...props}
    />
  );

  if (!label && !hint && !error) return control;

  return (
    <Field
      label={label}
      htmlFor={inputId}
      hint={hint}
      error={error}
      required={required}
      className={wrapperClassName}
    >
      {control}
    </Field>
  );
});

export const Select = forwardRef(function Select(
  { label, hint, error, required, options = [], placeholder, className, wrapperClassName, id, children, ...props },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <Field
      label={label}
      htmlFor={selectId}
      hint={hint}
      error={error}
      required={required}
      className={wrapperClassName}
    >
      <select
        ref={ref}
        id={selectId}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        className={controlClasses(Boolean(error), clsx('pr-8', className))}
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
    </Field>
  );
});

export const Textarea = forwardRef(function Textarea(
  { label, hint, error, required, rows = 4, className, wrapperClassName, id, ...props },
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
      className={wrapperClassName}
    >
      <textarea
        ref={ref}
        id={textareaId}
        rows={rows}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        className={controlClasses(Boolean(error), className)}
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
        className="mt-0.5 size-4 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
        {...props}
      />
      <div className="min-w-0">
        <label htmlFor={boxId} className="block text-sm text-slate-700">
          {label}
        </label>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
    </div>
  );
});

export default Input;
