import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { MapPin, Plus, Pencil, ArrowUp, ArrowDown, Trash2, School } from 'lucide-react';

import { routes as routesApi } from '../../api/resources.js';
import { useList, useRecord, useMutation, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  LoadingState,
  Drawer,
  NameCell,
  PageHeader,
  RowActions,
  StatusBadge,
} from '../../components/ui/index.js';

const routeSchema = z.object({
  name: z.string().trim().min(2, 'Required').max(120),
  code: z.string().trim().max(20).optional(),
  area: z.string().trim().max(120).optional(),
  morningStartTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  afternoonStartTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm'), z.literal('')]).optional(),
  corridorMeters: z.coerce.number().int().min(30).max(1000).optional(),
});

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

export function RoutesPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback((query) => routesApi.list({ ...query, q: debouncedSearch }), [debouncedSearch]);
  const { items, meta, loading, error, isEmpty, setPage, reload } = useList(fetcher);

  const columns = [
    { key: 'name', header: 'Route', render: (r) => <NameCell title={r.name} subtitle={r.area} /> },
    {
      key: 'code',
      header: 'Code',
      hideOnMobile: true,
      render: (r) => <span className="font-mono text-sm text-gray-600 dark:text-gray-300">{r.code ?? '—'}</span>,
    },
    {
      key: 'times',
      header: 'Departs',
      render: (r) => (
        <span className="tabular-nums text-gray-700 dark:text-gray-300">
          {[r.morningStartTime, r.afternoonStartTime].filter(Boolean).join(' · ') || '—'}
        </span>
      ),
    },
    {
      key: 'distance',
      header: 'Distance',
      hideOnMobile: true,
      render: (r) => (r.distanceKm ? `${r.distanceKm} km` : <span className="text-gray-400 dark:text-gray-500">—</span>),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (r) =>
        can(P.ROUTE_UPDATE) && (
          <RowActions>
            <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditing(r)}>
              Edit
            </Button>
          </RowActions>
        ),
    },
  ];

  // The stop editor replaces the list: a route and its stops are one task.
  if (selected) {
    return <RouteStopsPanel routeId={selected} onBack={() => setSelected(null)} />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Routes & stops"
        description="Where each bus runs, and where it picks children up"
        action={
          can(P.ROUTE_CREATE) && (
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add route
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search routes"
        onRowClick={(r) => setSelected(r._id)}
        emptyTitle="No routes yet"
        emptyDescription="A route is an ordered list of stops between the school and the neighbourhoods it serves."
        emptyAction={
          can(P.ROUTE_CREATE) && (
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add route
            </Button>
          )
        }
      />

      {editing && (
        <RouteFormModal
          route={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Stops                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Stop editor.
 *
 * Reordering is done with up/down buttons rather than drag-and-drop. Drag is
 * fiddly on a phone, invisible to a keyboard, and this list is rarely longer
 * than a dozen items. Each move sends the complete new order, which is what the
 * API expects.
 */
function RouteStopsPanel({ routeId, onBack }) {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);

  const fetcher = useCallback((id) => routesApi.get(id), []);
  const { data: route, loading, error, reload } = useRecord(fetcher, routeId);

  const reorder = useMutation((stopIds) => routesApi.reorderStops(routeId, stopIds));
  const remove = useMutation((stopId) => routesApi.removeStop(stopId));

  const move = async (index, direction) => {
    const stops = [...(route?.stops ?? [])];
    const target = index + direction;
    if (target < 0 || target >= stops.length) return;

    [stops[index], stops[target]] = [stops[target], stops[index]];

    const result = await reorder.run(stops.map((s) => s._id));
    if (result.ok) reload();
    else dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  const confirmRemove = async () => {
    const result = await remove.run(removing._id);
    setRemoving(null);

    if (result.ok) {
      dispatch(addToast({ message: `${removing.name} removed.`, variant: 'success' }));
      reload();
    } else {
      // Most often: children are still assigned to this stop.
      dispatch(addToast({ message: result.error.message, variant: 'error' }));
    }
  };

  if (loading) return <LoadingState label="Loading route…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title={route.name}
        description={[route.code, route.area].filter(Boolean).join(' · ')}
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onBack}>
              All routes
            </Button>
            {can(P.STOP_CREATE) && (
              <Button icon={Plus} onClick={() => setAdding(true)}>
                Add stop
              </Button>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap gap-2 pt-1">
          <Badge tone="info">{route.assignedStudentCount} students</Badge>
          {route.distanceKm && <Badge>{route.distanceKm} km</Badge>}
          <Badge>{route.corridorMeters} m corridor</Badge>
        </div>
      </PageHeader>

      <Card>
        <CardHeader title="Stops" description="In the order the bus visits them." />
        <CardBody className="p-0">
          {route.stops.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No stops yet"
              description="Add the first stop. The school itself is usually the last one on a morning run."
            />
          ) : (
            <ol className="divide-y divide-gray-100 dark:divide-gray-700">
              {route.stops.map((stop, index) => (
                <li key={stop._id} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-800 tabular-nums">
                    {stop.sequence}
                  </span>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-medium text-gray-900 dark:text-gray-100">{stop.name}</p>
                      {stop.isSchool && (
                        <Badge tone="info">
                          <School className="size-3" aria-hidden="true" />
                          School
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {stop.landmark ? `${stop.landmark} · ` : ''}
                      {stop.coordinates.lat.toFixed(4)}, {stop.coordinates.lng.toFixed(4)} ·{' '}
                      {stop.geofenceRadiusMeters} m geofence
                      {stop.morningArrivalTime ? ` · ${stop.morningArrivalTime}` : ''}
                    </p>
                  </div>

                  {can(P.STOP_UPDATE) && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton
                        icon={ArrowUp}
                        label={`Move ${stop.name} earlier`}
                        size="sm"
                        disabled={index === 0 || reorder.loading}
                        onClick={() => move(index, -1)}
                      />
                      <IconButton
                        icon={ArrowDown}
                        label={`Move ${stop.name} later`}
                        size="sm"
                        disabled={index === route.stops.length - 1 || reorder.loading}
                        onClick={() => move(index, 1)}
                      />
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${stop.name}`}
                        size="sm"
                        variant="ghost"
                        onClick={() => setRemoving(stop)}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </Card>

      {adding && (
        <StopFormModal
          routeId={routeId}
          nextSequence={route.stops.length + 1}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        loading={remove.loading}
        title={`Remove ${removing?.name}?`}
        message="The remaining stops are renumbered. This is refused if any child is still assigned to this stop."
        confirmLabel="Remove stop"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Forms                                                                      */
/* -------------------------------------------------------------------------- */

function RouteFormModal({ route, onClose, onSaved }) {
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

function StopFormModal({ routeId, nextSequence, onClose, onSaved }) {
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

export default RoutesPage;
