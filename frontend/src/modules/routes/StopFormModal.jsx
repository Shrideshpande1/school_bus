import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { routes as routesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input } from '../../components/ui/index.js';

/**
 * Add or edit a stop on a route.
 *
 * Lifted out of `RoutesPage` unchanged so the organisation chart can open it
 * from a route node. The caller supplies `nextSequence`, because where a new
 * stop lands in the running order is the parent's business, not the form's.
 */
const stopSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(120),
  landmark: z.string().trim().max(200).optional(),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  geofenceRadiusMeters: z.coerce.number().int().min(20).max(500).optional(),
  morningArrivalTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  afternoonArrivalTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  isSchool: z.boolean().optional(),
});

export function StopFormModal({ routeId, nextSequence, onClose, onSaved }) {
  const dispatch = useDispatch();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(stopSchema),
    defaultValues: { geofenceRadiusMeters: 100, isSchool: false },
  });

  const save = useMutation((values) => {
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    return routesApi.addStop(routeId, payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);
    if (result.ok) {
      dispatch(addToast({ message: `${values.name} added.`, variant: 'success' }));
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
      title="Add a stop"
      description={`It will be stop ${nextSequence} on this route.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Add stop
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

        <Input label="Stop name" required error={errors.name?.message} {...register('name')} />
        <Input
          label="Landmark"
          hint="Something a parent would recognise."
          error={errors.landmark?.message}
          {...register('landmark')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Latitude"
            type="number"
            step="any"
            required
            error={errors.lat?.message}
            {...register('lat')}
          />
          <Input
            label="Longitude"
            type="number"
            step="any"
            required
            error={errors.lng?.message}
            {...register('lng')}
          />
        </div>

        <Input
          label="Geofence radius (metres)"
          type="number"
          inputMode="numeric"
          hint="50–150 m suits most stops. Too tight and a bus on the far side of a wide road never registers."
          error={errors.geofenceRadiusMeters?.message}
          {...register('geofenceRadiusMeters')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Morning arrival"
            type="time"
            error={errors.morningArrivalTime?.message}
            {...register('morningArrivalTime')}
          />
          <Input
            label="Afternoon arrival"
            type="time"
            error={errors.afternoonArrivalTime?.message}
            {...register('afternoonArrivalTime')}
          />
        </div>
      </form>
    </Drawer>
  );
}

export default StopFormModal;
