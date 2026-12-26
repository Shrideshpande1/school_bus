import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { routes as routesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input } from '../../components/ui/index.js';

/**
 * Create or edit a route.
 *
 * Lifted out of `RoutesPage` unchanged so the organisation chart can open the
 * same form from a school node. One form, so the two screens cannot drift.
 */
const routeSchema = z.object({
  name: z.string().trim().min(2, 'Required').max(120),
  code: z.string().trim().max(20).optional(),
  area: z.string().trim().max(120).optional(),
  morningStartTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  afternoonStartTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  corridorMeters: z.coerce.number().int().min(30).max(1000).optional(),
});

export function RouteFormModal({ route, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(route?._id);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(routeSchema),
    defaultValues: {
      name: route?.name ?? '',
      code: route?.code ?? '',
      area: route?.area ?? '',
      morningStartTime: route?.morningStartTime ?? '',
      afternoonStartTime: route?.afternoonStartTime ?? '',
      corridorMeters: route?.corridorMeters ?? 150,
    },
  });

  const save = useMutation((values) => {
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    return isEdit ? routesApi.update(route._id, payload) : routesApi.create(payload);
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
      title={isEdit ? `Edit ${route.name}` : 'Add a route'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add route'}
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Code" hint="Short reference, e.g. RW03" error={errors.code?.message} {...register('code')} />
          <Input label="Area served" error={errors.area?.message} {...register('area')} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Morning departure"
            type="time"
            error={errors.morningStartTime?.message}
            {...register('morningStartTime')}
          />
          <Input
            label="Afternoon departure"
            type="time"
            error={errors.afternoonStartTime?.message}
            {...register('afternoonStartTime')}
          />
        </div>

        <Input
          label="Corridor width (metres)"
          type="number"
          inputMode="numeric"
          hint="How far from the route the bus may stray before it counts as a deviation."
          error={errors.corridorMeters?.message}
          {...register('corridorMeters')}
        />
      </form>
    </Drawer>
  );
}

export default RouteFormModal;
