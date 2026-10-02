import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { contractors as contractorsApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input, Select } from '../../components/ui/index.js';

/**
 * One form for drivers, caretakers and teachers.
 *
 * The three records differ in their compliance fields, not in their shape, so
 * the common part is written once and each kind adds its own. Writing it three
 * times would mean three places to forget that a contractor-employed driver
 * needs a contractor.
 *
 * Dates are the point of this screen rather than a detail: a driver whose
 * licence expired last week is a bus that should not leave the yard, and the
 * only way the office finds out is by someone having typed the date in here.
 */

const optionalDate = z.string().optional();

const baseSchema = z.object({
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(20).optional(),
  alternatePhone: z.string().trim().max(20).optional(),
  employeeCode: z.string().trim().max(40).optional(),
});

/** Employed by the school or by a contractor — and if a contractor, which one. */
const employedSchema = baseSchema
  .extend({
    employmentType: z.enum(['SCHOOL', 'CONTRACTOR']),
    contractorId: z.string().optional(),
    joinedOn: optionalDate,
    notes: z.string().max(2000).optional(),
  })
  .refine((d) => d.employmentType !== 'CONTRACTOR' || Boolean(d.contractorId), {
    message: 'Choose the contractor that employs them.',
    path: ['contractorId'],
  });

const SCHEMAS = {
  drivers: employedSchema,
  caretakers: employedSchema,
  teachers: baseSchema.extend({
    title: z.string().trim().max(20).optional(),
    email: z.union([z.string().trim().email('Enter a valid email address.'), z.literal('')]).optional(),
  }),
};

/**
 * The compliance dates each kind carries, rendered as a pair of columns.
 * `label` is what the office calls it, not what the field is called.
 */
const COMPLIANCE = {
  drivers: [
    ['licenceNumber', 'Licence number', 'text'],
    ['licenceExpiresOn', 'Licence expires', 'date'],
    ['policeVerifiedOn', 'Police verified on', 'date'],
    ['medicalExpiresOn', 'Medical expires', 'date'],
  ],
  caretakers: [
    ['policeVerifiedOn', 'Police verified on', 'date'],
    ['policeVerificationExpiresOn', 'Verification expires', 'date'],
    ['trainingCompletedOn', 'Training completed', 'date'],
    ['firstAidExpiresOn', 'First aid expires', 'date'],
  ],
  teachers: [],
};

/** `<input type="date">` wants YYYY-MM-DD; the API returns ISO timestamps. */
const asDateInput = (value) => (value ? String(value).slice(0, 10) : '');

export function StaffFormModal({ kind, api, record, title, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(record?._id);
  const employed = kind !== 'teachers';
  const compliance = COMPLIANCE[kind] ?? [];

  const [contractorOptions, setContractorOptions] = useState([]);

  const complianceDefaults = Object.fromEntries(
    compliance.map(([name, , type]) => [
      name,
      type === 'date' ? asDateInput(record?.[name]) : (record?.[name] ?? ''),
    ]),
  );

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    // The compliance fields are optional strings; only the shared part is validated
    // client-side, and the server validates all of it either way.
    resolver: zodResolver(SCHEMAS[kind] ?? baseSchema),
    defaultValues: {
      firstName: record?.firstName ?? '',
      lastName: record?.lastName ?? '',
      phone: record?.phone ?? '',
      alternatePhone: record?.alternatePhone ?? '',
      employeeCode: record?.employeeCode ?? '',
      ...(employed
        ? {
            employmentType: record?.employmentType ?? 'SCHOOL',
            contractorId: record?.contractorId?._id ?? record?.contractorId ?? '',
            joinedOn: asDateInput(record?.joinedOn),
            notes: record?.notes ?? '',
          }
        : {
            title: record?.title ?? '',
            email: record?.email ?? '',
          }),
      ...complianceDefaults,
    },
  });

  const employmentType = watch('employmentType');

  useEffect(() => {
    if (!employed) return;
    contractorsApi
      .list({ limit: 100 })
      .then(({ data }) => setContractorOptions(data.map((c) => ({ value: c._id, label: c.name }))))
      .catch(() => setContractorOptions([]));
  }, [employed]);

  const save = useMutation((values) => {
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));

    // A school-employed person must clear the contractor, not merely omit it —
    // otherwise moving someone back in-house would leave the old link in place.
    if (employed) {
      payload.contractorId = values.employmentType === 'CONTRACTOR' ? values.contractorId : null;
    }

    return isEdit ? api.update(record._id, payload) : api.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);
    if (result.ok) {
      dispatch(addToast({ message: `${values.firstName} saved.`, variant: 'success' }));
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
      title={isEdit ? `Edit ${record.firstName} ${record.lastName ?? ''}`.trim() : `Add a ${title}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : `Add ${title}`}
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="First name" required error={errors.firstName?.message} {...register('firstName')} />
          <Input label="Last name" error={errors.lastName?.message} {...register('lastName')} />
        </div>

        {!employed && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Title" hint="Mr, Ms, Dr…" error={errors.title?.message} {...register('title')} />
            <Input label="Email" type="email" error={errors.email?.message} {...register('email')} />
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />
          {employed ? (
            <Input
              label="Alternate phone"
              type="tel"
              error={errors.alternatePhone?.message}
              {...register('alternatePhone')}
            />
          ) : (
            <Input label="Employee code" error={errors.employeeCode?.message} {...register('employeeCode')} />
          )}
        </div>

        {employed && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Employed by"
                required
                options={[
                  { value: 'SCHOOL', label: 'The school' },
                  { value: 'CONTRACTOR', label: 'A contractor' },
                ]}
                error={errors.employmentType?.message}
                {...register('employmentType')}
              />
              {employmentType === 'CONTRACTOR' && (
                <Select
                  label="Contractor"
                  required
                  placeholder="Choose a contractor"
                  options={contractorOptions}
                  error={errors.contractorId?.message}
                  {...register('contractorId')}
                />
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Employee code" error={errors.employeeCode?.message} {...register('employeeCode')} />
              <Input label="Joined on" type="date" error={errors.joinedOn?.message} {...register('joinedOn')} />
            </div>
          </>
        )}

        {compliance.length > 0 && (
          <fieldset className="space-y-4 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
            <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">Compliance</legend>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Leave a date blank if you do not have it yet. An expiry that has passed is flagged on the
              list.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {compliance.map(([name, label, type]) => (
                <Input key={name} label={label} type={type} error={errors[name]?.message} {...register(name)} />
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </Drawer>
  );
}

export default StaffFormModal;
