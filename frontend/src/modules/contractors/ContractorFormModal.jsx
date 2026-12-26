import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { contractors as contractorsApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input } from '../../components/ui/index.js';

/**
 * Create or edit a haulage firm.
 *
 * Lifted out of `ContractorsPage` unchanged so that the organisation chart can
 * open the same form from a school node. One form, so the two screens cannot
 * drift into validating a contractor differently.
 */
const schema = z.object({
  name: z.string().trim().min(2, 'Required').max(160),
  legalName: z.string().trim().max(200).optional(),
  contactPerson: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.union([z.string().trim().email('Enter a valid email address.'), z.literal('')]).optional(),
  contractStartsOn: z.string().optional(),
  contractEndsOn: z.string().optional(),
  notes: z.string().max(2000).optional(),
});

export function ContractorFormModal({ contractor, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(contractor?._id);

  /** `<input type="date">` wants YYYY-MM-DD; the API returns ISO. */
  const asDateInput = (value) => (value ? String(value).slice(0, 10) : '');

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: contractor?.name ?? '',
      legalName: contractor?.legalName ?? '',
      contactPerson: contractor?.contactPerson ?? '',
      phone: contractor?.phone ?? '',
      email: contractor?.email ?? '',
      contractStartsOn: asDateInput(contractor?.contractStartsOn),
      contractEndsOn: asDateInput(contractor?.contractEndsOn),
      notes: contractor?.notes ?? '',
    },
  });

  const save = useMutation((values) => {
    // Empty strings would fail date and email validation server-side.
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    return isEdit ? contractorsApi.update(contractor._id, payload) : contractorsApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);
    if (result.ok) {
      dispatch(addToast({ message: `${values.name} saved.`, variant: 'success' }));
      onSaved();
      return;
    }
    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${contractor.name}` : 'Add a contractor'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add contractor'}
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

        <Input label="Name" required error={errors.name?.message} {...register('name')} />
        <Input
          label="Legal name"
          hint="If it differs from the name your staff use."
          error={errors.legalName?.message}
          {...register('legalName')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Contact person" error={errors.contactPerson?.message} {...register('contactPerson')} />
          <Input label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />
        </div>

        <Input label="Email" type="email" error={errors.email?.message} {...register('email')} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Contract starts"
            type="date"
            error={errors.contractStartsOn?.message}
            {...register('contractStartsOn')}
          />
          <Input
            label="Contract ends"
            type="date"
            error={errors.contractEndsOn?.message}
            {...register('contractEndsOn')}
          />
        </div>
      </form>
    </Drawer>
  );
}

export default ContractorFormModal;
