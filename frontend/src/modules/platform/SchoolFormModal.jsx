import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { platform as platformApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input } from '../../components/ui/index.js';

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
    },
  });

  const name = watch('name');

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
          <Alert variant="info" title="The school starts on trial">
            A temporary password for the administrator is shown to you once, on the next screen.
          </Alert>
        )}
      </form>
    </Drawer>
  );
}

export default SchoolFormModal;
