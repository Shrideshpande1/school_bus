import { useState } from 'react';
import { useDispatch } from 'react-redux';

import { platformBilling as api } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  Textarea,
} from '../../components/ui/index.js';
import {
  formatPaise,
  toPaise,
  toRupees,
  FEATURE_KEYS,
  FEATURE_LABEL,
  TERMS,
} from '../billing/billingLook.js';

/**
 * Create or edit a package (`SA-18`).
 *
 * Prices are typed in rupees and sent in paise — the conversion happens once,
 * here, at the only point in the product where a rupee figure exists. Nothing
 * downstream ever does arithmetic on one.
 *
 * Editing deliberately says nothing about existing subscriptions, because it
 * does nothing to them: a subscription carries its own snapshot of what was
 * sold. The note on the drawer says so, because somebody raising a price will
 * reasonably wonder.
 */
const BLANK_TERMS = {
  ONE_YEAR: { enabled: true, discountPercent: 0 },
  TWO_YEARS: { enabled: false, discountPercent: 5 },
  THREE_YEARS: { enabled: false, discountPercent: 10 },
};

export function PackageDrawer({ pkg, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(pkg?.publicId);

  const [form, setForm] = useState(() => ({
    name: pkg?.name ?? '',
    code: pkg?.code ?? '',
    description: pkg?.description ?? '',
    pricePerYear: pkg ? String(toRupees(pkg.pricePerYearPaise)) : '',
    setupFee: pkg ? String(toRupees(pkg.setupFeePaise ?? 0)) : '0',
    trialDays: String(pkg?.trialDays ?? 30),
    maxStudents: pkg?.limits?.maxStudents ?? '',
    maxBuses: pkg?.limits?.maxBuses ?? '',
    maxStaff: pkg?.limits?.maxStaff ?? '',
    isActive: pkg?.isActive ?? true,
    isTrial: pkg?.isTrial ?? false,
    isPublic: pkg?.isPublic ?? true,
  }));

  const [terms, setTerms] = useState(() => {
    if (!pkg?.terms?.length) return BLANK_TERMS;

    return Object.fromEntries(
      Object.entries(BLANK_TERMS).map(([key, value]) => {
        const sold = pkg.terms.find((t) => t.term === key);
        return [key, sold ? { enabled: true, discountPercent: sold.discountPercent } : value];
      }),
    );
  });

  const [features, setFeatures] = useState(() =>
    Object.fromEntries(FEATURE_KEYS.map((key) => [key, pkg?.features?.[key] ?? false])),
  );

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = useMutation((body) =>
    isEdit ? api.updatePackage(pkg.publicId, body) : api.createPackage(body),
  );

  /** Empty means unlimited, which is not the same as zero. */
  const limit = (value) => (value === '' || value === null ? null : Number(value));

  const submit = async () => {
    const chosen = Object.entries(terms)
      .filter(([, value]) => value.enabled)
      .map(([term, value]) => ({ term, discountPercent: Number(value.discountPercent) || 0 }));

    if (chosen.length === 0) {
      dispatch(addToast({ message: 'Choose at least one term.', variant: 'error' }));
      return;
    }

    const result = await save.run({
      name: form.name,
      code: form.code,
      description: form.description || undefined,
      pricePerYearPaise: toPaise(form.pricePerYear),
      setupFeePaise: toPaise(form.setupFee),
      trialDays: Number(form.trialDays) || 0,
      terms: chosen,
      limits: {
        maxStudents: limit(form.maxStudents),
        maxBuses: limit(form.maxBuses),
        maxStaff: limit(form.maxStaff),
      },
      features,
      isActive: form.isActive,
      isTrial: form.isTrial,
      isPublic: form.isPublic,
    });

    if (result.ok) {
      dispatch(addToast({ message: `${form.name} saved.`, variant: 'success' }));
      onSaved?.(result.data);
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  const perYearPaise = toPaise(form.pricePerYear);

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${pkg.name}` : 'Add a package'}
      description="What a school buys, and what it gets"
      size="lg"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={save.loading} disabled={!form.name || !form.code}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {save.error && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        {isEdit && (
          <Alert variant="info">
            Changing this does not restate anything already sold. A subscription keeps the price,
            the limits and the features it was sold at.
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" required value={form.name} onChange={set('name')} placeholder="Standard" />
          <Input
            label="Code"
            required
            className="font-mono"
            hint="Lowercase, stable. Used in reports."
            value={form.code}
            onChange={set('code')}
            placeholder="standard"
            disabled={isEdit}
          />
        </div>

        <Textarea label="Description" rows={2} value={form.description} onChange={set('description')} />

        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Price a year (₹)"
            type="number"
            inputMode="decimal"
            required
            value={form.pricePerYear}
            onChange={set('pricePerYear')}
            hint={perYearPaise ? formatPaise(perYearPaise) : undefined}
          />
          <Input
            label="One-off setup (₹)"
            type="number"
            inputMode="decimal"
            value={form.setupFee}
            onChange={set('setupFee')}
          />
          <Input
            label="Trial days"
            type="number"
            inputMode="numeric"
            value={form.trialDays}
            onChange={set('trialDays')}
          />
        </div>

        {/* Terms. The discount belongs to the term, not to the sale. */}
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Terms it is sold on
          </legend>

          <div className="space-y-2 rounded-sm border border-gray-300 p-3 dark:border-gray-600">
            {TERMS.map(({ value, label }) => {
              const term = terms[value];
              const years = { ONE_YEAR: 1, TWO_YEARS: 2, THREE_YEARS: 3 }[value];
              const net = Math.round(
                perYearPaise * years * (1 - (Number(term.discountPercent) || 0) / 100),
              );

              return (
                <div key={value} className="flex flex-wrap items-center gap-3">
                  <Checkbox
                    label={label}
                    className="min-w-36"
                    checked={term.enabled}
                    onChange={(e) =>
                      setTerms((t) => ({ ...t, [value]: { ...t[value], enabled: e.target.checked } }))
                    }
                  />

                  <Input
                    type="number"
                    inputMode="decimal"
                    aria-label={`${label} discount percent`}
                    className="w-20"
                    wrapperClassName="w-24"
                    disabled={!term.enabled}
                    value={term.discountPercent}
                    onChange={(e) =>
                      setTerms((t) => ({
                        ...t,
                        [value]: { ...t[value], discountPercent: e.target.value },
                      }))
                    }
                  />
                  <span className="text-xs text-gray-500 dark:text-gray-400">% off</span>

                  {term.enabled && perYearPaise > 0 && (
                    <span className="ml-auto text-sm tabular-nums text-gray-700 dark:text-gray-200">
                      {formatPaise(net)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        {/* Limits. Blank is unlimited. */}
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Seat limits
          </legend>

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Students"
              type="number"
              inputMode="numeric"
              placeholder="Unlimited"
              value={form.maxStudents}
              onChange={set('maxStudents')}
            />
            <Input
              label="Buses"
              type="number"
              inputMode="numeric"
              placeholder="Unlimited"
              value={form.maxBuses}
              onChange={set('maxBuses')}
            />
            <Input
              label="Staff"
              type="number"
              inputMode="numeric"
              placeholder="Unlimited"
              value={form.maxStaff}
              onChange={set('maxStaff')}
            />
          </div>
          <p className="mt-1 px-1 text-xs text-gray-500 dark:text-gray-400">
            Leave blank for unlimited. A school at its limit is refused the next record, not
            switched off.
          </p>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Features included
          </legend>

          <div className="grid gap-2 rounded-sm border border-gray-300 p-3 sm:grid-cols-2 dark:border-gray-600">
            {FEATURE_KEYS.map((key) => (
              <Checkbox
                key={key}
                label={FEATURE_LABEL[key]}
                checked={features[key]}
                onChange={(e) => setFeatures((f) => ({ ...f, [key]: e.target.checked }))}
              />
            ))}
          </div>
        </fieldset>

        <Checkbox
          label="Available to sell"
          hint="Withdrawing it leaves existing schools on it."
          checked={form.isActive}
          onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
        />

        <Checkbox
          label="Show it to schools in their own catalogue"
          hint="Off keeps it sellable by us and invisible to buyers — which is what a negotiated rate for one school needs."
          checked={form.isPublic}
          onChange={(e) => setForm((f) => ({ ...f, isPublic: e.target.checked }))}
        />

        {/*
          A trial is a row in the catalogue rather than a checkbox on the
          sale, because a school browsing has to be able to see it and start
          it for itself. The price is ignored on one of these — a trial is
          free by construction, not by somebody remembering to type a zero.
        */}
        <Checkbox
          label="This package is the free trial"
          hint={`A school can start it itself, once ever, for ${form.trialDays || 0} days. No quotation, no invoice, no money.`}
          checked={form.isTrial}
          onChange={(e) => setForm((f) => ({ ...f, isTrial: e.target.checked }))}
        />
      </div>
    </Drawer>
  );
}

export default PackageDrawer;
