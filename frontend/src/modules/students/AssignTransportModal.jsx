import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import {
  buses as busesApi,
  routes as routesApi,
  assignments as assignmentsApi,
} from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Checkbox, Drawer, Select } from '../../components/ui/index.js';

/**
 * Put a child on a bus.
 *
 * Lifted out of `StudentsPage` unchanged so the organisation chart can open it
 * from a student node. Self-contained: it loads its own buses, routes and the
 * stops of whichever route is chosen, and owns the over-capacity retry.
 *
 * Creating an assignment never edits one — the server closes the old record and
 * opens a new one, which is what keeps the history honest (ADR-005, ADR-008).
 * The warning about replacing an existing assignment is shown rather than
 * implied, so the person doing it knows the history is being added to.
 */
const assignSchema = z
  .object({
    busId: z.string().min(1, 'Choose a bus'),
    routeId: z.string().min(1, 'Choose a route'),
    pickupStopId: z.string().min(1, 'Choose a pickup stop'),
    dropStopId: z.string().min(1, 'Choose a drop-off stop'),
    morningTrip: z.boolean().default(true),
    afternoonTrip: z.boolean().default(true),
    notes: z.string().max(1000).optional(),
  })
  .refine((d) => d.morningTrip || d.afternoonTrip, {
    message: 'Choose at least one of the morning or afternoon trip.',
    path: ['morningTrip'],
  });

export function AssignTransportModal({ student, onClose, onSaved }) {
  const dispatch = useDispatch();
  const [busOptions, setBusOptions] = useState([]);
  const [routeOptions, setRouteOptions] = useState([]);
  const [stops, setStops] = useState([]);
  const [overCapacity, setOverCapacity] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(assignSchema),
    defaultValues: { morningTrip: true, afternoonTrip: true },
  });

  const routeId = watch('routeId');

  useEffect(() => {
    busesApi
      .list({ limit: 100 })
      .then(({ data }) =>
        setBusOptions(data.map((b) => ({ value: b._id, label: `${b.fleetNumber} · ${b.capacity} seats` }))),
      )
      .catch(() => setBusOptions([]));

    routesApi
      .list({ limit: 100 })
      .then(({ data }) => setRouteOptions(data.map((r) => ({ value: r._id, label: r.name }))))
      .catch(() => setRouteOptions([]));
  }, []);

  // Stops belong to a route; the server rejects a stop from a different one.
  useEffect(() => {
    if (!routeId) {
      setStops([]);
      return;
    }
    routesApi
      .stops(routeId)
      .then((data) => setStops(data.map((s) => ({ value: s._id, label: `${s.sequence}. ${s.name}` }))))
      .catch(() => setStops([]));
  }, [routeId]);

  const save = useMutation((values) =>
    assignmentsApi.create({ ...values, studentId: student._id, allowOverCapacity: overCapacity }),
  );

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      const { capacity } = result.data;
      dispatch(
        addToast({
          message: `${student.firstName} assigned. ${capacity.assigned}/${capacity.capacity} seats used.`,
          variant: 'success',
        }),
      );
      onSaved();
      return;
    }

    // Offer the override only once the server has said the bus is full.
    if (result.error.code === 'CAPACITY_EXCEEDED') {
      setOverCapacity(false);
    }
    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  const isFull = save.error?.code === 'CAPACITY_EXCEEDED';

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Assign transport for ${student.firstName}`}
      description="Reassigning keeps the previous arrangement in the student's history."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading} variant={isFull && overCapacity ? 'danger' : 'primary'}>
            {isFull && overCapacity ? 'Assign anyway' : 'Assign'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {save.error && !save.error.fieldErrors && (
          <Alert variant={isFull ? 'warning' : 'error'} correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        {isFull && (
          <Checkbox
            label="Assign over capacity anyway"
            hint="This is recorded in the audit log. Only do it when a seat genuinely exists."
            checked={overCapacity}
            onChange={(e) => setOverCapacity(e.target.checked)}
          />
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Bus"
            required
            placeholder="Choose a bus"
            options={busOptions}
            error={errors.busId?.message}
            {...register('busId')}
          />
          <Select
            label="Route"
            required
            placeholder="Choose a route"
            options={routeOptions}
            error={errors.routeId?.message}
            {...register('routeId')}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Pickup stop"
            required
            placeholder={routeId ? 'Choose a stop' : 'Choose a route first'}
            options={stops}
            disabled={!routeId}
            error={errors.pickupStopId?.message}
            {...register('pickupStopId')}
          />
          <Select
            label="Drop-off stop"
            required
            placeholder={routeId ? 'Choose a stop' : 'Choose a route first'}
            options={stops}
            disabled={!routeId}
            hint="Usually the same stop, but not always."
            error={errors.dropStopId?.message}
            {...register('dropStopId')}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Which trips</legend>
          <Checkbox label="Morning" {...register('morningTrip')} />
          <Checkbox label="Afternoon" {...register('afternoonTrip')} />
          {errors.morningTrip?.message && (
            <p role="alert" className="text-xs text-status-danger">
              {errors.morningTrip.message}
            </p>
          )}
        </fieldset>
      </form>
    </Drawer>
  );
}


export default AssignTransportModal;
