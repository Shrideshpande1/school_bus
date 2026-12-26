import { useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { platform as platformApi, platformBilling } from '../../api/resources.js';
import { useMutation, useRecord } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input, Select } from '../../components/ui/index.js';
import { formatPaise, TERM_LABEL } from '../billing/billingLook.js';

/**
 * Create a tenant, or edit one.
 *
 * On create, the first administrator is part of the same form. A school with
 * nobody who can sign in is not a usable tenant — it would need a second step
 * that is easy to forget, and until it happened the only way in would be
 * another system admin acting inside somebody else's school.
 *
 * Status is deliberately absent. Suspending a tenant goes through its own
 * control, which asks for a reason, so it cannot happen as a side effect of
 * correcting an address.
 */
const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, 'Lowercase letters, numbers and hyphens.');

const createSchema = z.object({
  name: z.string().trim().min(2, 'Required').max(160),
  slug: slugField,
  city: z.string().trim().max(80).optional(),
  timezone: z.string().trim().max(64).optional(),
  adminFirstName: z.string().trim().min(1, 'Required').max(80),
  adminLastName: z.string().trim().max(80).optional(),
  adminEmail: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  adminPhone: z.string().trim().max(20).optional(),
  /**
   * What they are being put on (`SA-19`, `SA-26`).
   *
   * Optional in the schema because a school can still be created and sold to
   * later — but the form asks for it, because a school that arrives on
   * nothing is one the access gate has to leave wide open for ever.
   */
  packageId: z.string().trim().optional(),
  term: z.string().trim().optional(),
});

const editSchema = z.object({
  name: z.string().trim().min(2, 'Required').max(160),
  city: z.string().trim().max(80).optional(),
  timezone: z.string().trim().max(64).optional(),
});

/** Suggests a slug from the name, so most people never think about the field. */
const slugify = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);

export function SchoolFormModal({ school, onClose, onCreated, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(school?._id);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: zodResolver(isEdit ? editSchema : createSchema),
    defaultValues: {
      name: school?.name ?? '',
      slug: school?.slug ?? '',
      city: school?.city ?? '',
      timezone: school?.timezone ?? 'Asia/Kolkata',
      adminFirstName: '',
      adminLastName: '',
      adminEmail: '',
      adminPhone: '',
      packageId: '',
      term: 'ONE_YEAR',
    },
  });

  const name = watch('name');
  const packageId = watch('packageId');
  const term = watch('term');

  /*
   * The catalogue, loaded only when creating. An edit does not re-sell, and
   * a school's package is changed from its own billing drawer where the
   * replaced subscription is visible.
   */
  const catalogueFetcher = useCallback(
    () => (isEdit ? Promise.resolve([]) : platformBilling.packages({})),
    [isEdit],
  );
  const { data: packages } = useRecord(catalogueFetcher, isEdit ? 'none' : 'packages-for-school');

  const chosen = (packages ?? []).find((p) => p.publicId === packageId);
  const quote = chosen?.terms?.find((t) => t.term === term);

  const save = useMutation((values) => {
    const common = {
      name: values.name,
      ...(values.timezone ? { timezone: values.timezone } : {}),
      ...(values.city ? { address: { city: values.city } } : {}),
    };

    if (isEdit) return platformApi.updateSchool(school._id, common);

    return platformApi.createSchool({
      ...common,
      slug: values.slug,
      admin: {
        email: values.adminEmail,
        firstName: values.adminFirstName,
        ...(values.adminLastName ? { lastName: values.adminLastName } : {}),
        ...(values.adminPhone ? { phone: values.adminPhone } : {}),
      },
      ...(values.packageId
        ? {
            package: {
              packageId: values.packageId,
              term: values.term || 'ONE_YEAR',
              // A trial package is sold as a trial; everything else is sold.
              trial: Boolean(
                (packages ?? []).find((p) => p.publicId === values.packageId)?.isTrial,
              ),
            },
          }
        : {}),
    });
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      if (isEdit) {
        dispatch(addToast({ message: `${values.name} saved.`, variant: 'success' }));
        onSaved?.();
      } else {
        // The caller shows the administrator's one-time password.
        onCreated?.(result.data);
      }
      return;
    }

    // The server names the field; `admin.email` maps onto `adminEmail` here.
    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      const mapped = field.startsWith('admin.')
        ? `admin${field.slice(6, 7).toUpperCase()}${field.slice(7)}`
        : field;
      setError(mapped, { message });
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${school.name}` : 'Add a school'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Create school'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {save.error && !save.error.fieldErrors && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        <Input
          label="School name"
          required
          error={errors.name?.message}
          {...register('name', {
            // Fill the slug from the name until somebody edits it themselves.
            onChange: (e) => {
              if (!isEdit && !dirtyFields.slug) setValue('slug', slugify(e.target.value));
            },
          })}
        />

        {!isEdit && (
          <Input
            label="Short name"
            required
            hint="Used in sign-in links and never shown to parents. Cannot be changed later."
            error={errors.slug?.message}
            {...register('slug')}
          />
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="City" error={errors.city?.message} {...register('city')} />
          <Input label="Time zone" error={errors.timezone?.message} {...register('timezone')} />
        </div>

        {!isEdit && (
          <fieldset className="space-y-4 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
            <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">First administrator</legend>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {name ? `Who will run ${name}.` : 'Who will run the school.'} A tenant with no
              administrator is one nobody can sign in to, so this is created with it.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="First name"
                required
                error={errors.adminFirstName?.message}
                {...register('adminFirstName')}
              />
              <Input
                label="Last name"
                error={errors.adminLastName?.message}
                {...register('adminLastName')}
              />
            </div>

            <Input
              label="Email"
              type="email"
              required
              hint="This is what they sign in with."
              error={errors.adminEmail?.message}
              {...register('adminEmail')}
            />
            <Input
              label="Phone"
              type="tel"
              error={errors.adminPhone?.message}
              {...register('adminPhone')}
            />
          </fieldset>
        )}

        {!isEdit && (
          <fieldset className="space-y-4 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
            <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">
              Package
            </legend>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              What they start on. Leaving it empty creates the school with no subscription, which
              means no seat limits and no expiry — correct for a school you are migrating, and
              wrong for a new customer.
            </p>

            <Select
              label="Package"
              placeholder="No package — unlimited and never expires"
              options={(packages ?? []).map((p) => ({
                value: p.publicId,
                label: p.isTrial
                  ? `${p.name} — ${p.trialDays}-day trial`
                  : `${p.name} — ${formatPaise(p.pricePerYearPaise, p.currency)} a year`,
              }))}
              {...register('packageId')}
            />

            {chosen && !chosen.isTrial && (
              <Select
                label="Term"
                options={(chosen.terms ?? []).map((t) => ({
                  value: t.term,
                  label: `${TERM_LABEL[t.term] ?? t.term}${
                    t.discountPercent > 0 ? ` — ${t.discountPercent}% off` : ''
                  }`,
                }))}
                {...register('term')}
              />
            )}

            {chosen?.isTrial && (
              <Alert variant="info">
                {chosen.trialDays} days, free, ending on a date. They can buy a package from their
                own Billing page before it runs out.
              </Alert>
            )}

            {chosen && !chosen.isTrial && quote && (
              <p className="text-sm text-gray-600 dark:text-gray-300">
                The term starts today and is sold at{' '}
                <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                  {formatPaise(chosen.pricePerYearPaise, chosen.currency)}
                </span>{' '}
                a year. Raise the invoice from the school's own billing drawer afterwards.
              </p>
            )}
          </fieldset>
        )}

        {!isEdit && (
          <Alert variant="info" title="One temporary password, shown once">
            The administrator's temporary password appears on the next screen and nowhere else.
          </Alert>
        )}
      </form>
    </Drawer>
  );
}

export default SchoolFormModal;
