import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { buses as busesApi, contractors as contractorsApi, routes as routesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input, Select } from '../../components/ui/index.js';

/**
 * Create or edit a bus.
 *
 * Mirrors the server's ownership rule: a contractor-owned bus needs a
 * contractor, a school-owned one must not have it. The server enforces this
 * regardless — this is here so the person filling the form finds out now rather
 * than on submit.
 *
 * Chassis number is set once and then read-only, because changing it means this
 * is a different vehicle, which is a new record rather than an edit. The server
 * omits it from the update schema for the same reason.
 */
const buildSchema = (isEdit) =>
  z
    .object({
      fleetNumber: z.string().trim().min(1, 'Required').max(20),
      ownershipType: z.enum(['SCHOOL', 'CONTRACTOR']),
      contractorId: z.string().optional(),
      registrationNumber: z.string().trim().min(4, 'Required').max(20),
      /*
       * Required when creating, absent when editing. The API never returns it
       * (`select: false`) and `busUpdateSchema` omits it, so on edit there is
       * nothing to prefill and nothing to resubmit. Requiring it here failed
       * every edit against a field that is not on screen, which made the save
       * do nothing and say nothing.
       */
      chassisNumber: isEdit ? z.string().optional() : z.string().trim().min(4, 'Required').max(40),
      capacity: z.coerce.number().int().min(1, 'At least 1').max(120),
      crewMode: z.enum(['DRIVER_AND_CARETAKER', 'DRIVER_ONLY']),
      make: z.string().trim().max(60).optional(),
      model: z.string().trim().max(60).optional(),
      manufacturedYear: z.union([z.coerce.number().int().min(1980).max(2100), z.literal('')]).optional(),
      defaultRouteId: z.string().optional(),
      notes: z.string().max(2000).optional(),
    })
    .refine((d) => d.ownershipType !== 'CONTRACTOR' || Boolean(d.contractorId), {
      message: 'Choose the contractor that operates this bus.',
      path: ['contractorId'],
    });

export function BusFormModal({ bus, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(bus?._id);

  const [contractorOptions, setContractorOptions] = useState([]);
  const [routeOptions, setRouteOptions] = useState([]);

  const schema = useMemo(() => buildSchema(isEdit), [isEdit]);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      fleetNumber: bus?.fleetNumber ?? '',
      ownershipType: bus?.ownershipType ?? 'SCHOOL',
      contractorId: bus?.contractorId?._id ?? bus?.contractorId ?? '',
      registrationNumber: bus?.registrationNumber ?? '',
      // Never returned by the API; shown blank on edit and not resubmitted.
      chassisNumber: bus?.chassisNumber ?? '',
      capacity: bus?.capacity ?? 40,
      crewMode: bus?.crewMode ?? 'DRIVER_AND_CARETAKER',
      make: bus?.make ?? '',
      model: bus?.model ?? '',
      manufacturedYear: bus?.manufacturedYear ?? '',
      defaultRouteId: bus?.defaultRouteId?._id ?? bus?.defaultRouteId ?? '',
      notes: bus?.notes ?? '',
    },
  });

  const ownershipType = watch('ownershipType');

  useEffect(() => {
    // Both lists are small; a plain fetch is enough.
    contractorsApi
      .list({ limit: 100 })
      .then(({ data }) => setContractorOptions(data.map((c) => ({ value: c._id, label: c.name }))))
      .catch(() => setContractorOptions([]));

    routesApi
      .list({ limit: 100 })
      .then(({ data }) => setRouteOptions(data.map((r) => ({ value: r._id, label: r.name }))))
      .catch(() => setRouteOptions([]));
  }, []);

  const save = useMutation(async (values) => {
    const payload = {
      ...values,
      manufacturedYear: values.manufacturedYear === '' ? undefined : values.manufacturedYear,
      // A school-owned bus must send null, not an empty string.
      contractorId: values.ownershipType === 'CONTRACTOR' ? values.contractorId : null,
      defaultRouteId: values.defaultRouteId || null,
    };

    if (isEdit) {
      // Immutable: the server rejects it anyway, but do not send it.
      delete payload.chassisNumber;
      return busesApi.update(bus._id, payload);
    }
    return busesApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      dispatch(addToast({ message: `${values.fleetNumber} saved.`, variant: 'success' }));
      onSaved();
      return;
    }

    // Map server-side field errors back onto the form.
    if (result.error.fieldErrors) {
      for (const [field, message] of Object.entries(result.error.fieldErrors)) {
        setError(field, { message });
      }
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${bus.fleetNumber}` : 'Add a bus'}
      description={isEdit ? undefined : 'Vehicle details and who operates it.'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add bus'}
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
          <Input
            label="Fleet number"
            hint="The number painted on the bus, e.g. BUS-01"
            required
            error={errors.fleetNumber?.message}
            {...register('fleetNumber')}
          />
          <Input
            label="Registration number"
            required
            className="font-mono"
            error={errors.registrationNumber?.message}
            {...register('registrationNumber')}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Operated by"
            required
            options={[
              { value: 'SCHOOL', label: 'The school' },
              { value: 'CONTRACTOR', label: 'A contractor' },
            ]}
            error={errors.ownershipType?.message}
            {...register('ownershipType')}
          />

          {ownershipType === 'CONTRACTOR' && (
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

        {!isEdit && (
          <Input
            label="Chassis number"
            hint="Set once and cannot be changed later — it is the vehicle's permanent identity."
            required
            className="font-mono"
            error={errors.chassisNumber?.message}
            {...register('chassisNumber')}
          />
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Seating capacity"
            type="number"
            inputMode="numeric"
            required
            error={errors.capacity?.message}
            {...register('capacity')}
          />
          <Input label="Make" error={errors.make?.message} {...register('make')} />
          <Input label="Model" error={errors.model?.message} {...register('model')} />
        </div>

        {/*
          Asked here, with the vehicle, rather than only in the crew drawer.
          How many people crew a van is decided when the van is bought, not
          each time the rota changes, and a bus created without the answer
          defaults to two — the safe direction, because the wrong default
          there withholds a permission rather than granting one.
        */}
        <Select
          label="Crew on this vehicle"
          required
          hint="A driver-only vehicle has no caretaker, so its driver records attendance on it."
          options={[
            { value: 'DRIVER_AND_CARETAKER', label: 'Driver and caretaker' },
            { value: 'DRIVER_ONLY', label: 'Driver only — minivan or small bus' },
          ]}
          error={errors.crewMode?.message}
          {...register('crewMode')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Year of manufacture"
            type="number"
            inputMode="numeric"
            error={errors.manufacturedYear?.message}
            {...register('manufacturedYear')}
          />
          <Select
            label="Usual route"
            placeholder="Not assigned"
            hint="A trip records the route it actually ran."
            options={routeOptions}
            error={errors.defaultRouteId?.message}
            {...register('defaultRouteId')}
          />
        </div>
      </form>
    </Drawer>
  );
}

export default BusFormModal;
