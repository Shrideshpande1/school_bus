import { useCallback, useState } from 'react';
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
  ActionIcon,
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
import { RouteFormModal } from './RouteFormModal.jsx';
import { StopFormModal } from './StopFormModal.jsx';

export function RoutesPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback((query) => routesApi.list({ ...query, q: debouncedSearch }), [debouncedSearch]);
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'name',
      sortKey: 'name',
      header: 'Route',
      render: (r) => <NameCell title={r.name} subtitle={r.area} />,
    },
    {
      key: 'code',
      sortKey: 'code',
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
            <ActionIcon
              intent="edit"
              icon={Pencil}
              label={`Edit ${r.name}`}
              onClick={() => setEditing(r)}
            />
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
      <DataTable
        /* In the toolbar, not a page header: it acts on this list. */
        actions={
          can(P.ROUTE_CREATE) && (
            <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
              Add route
            </Button>
          )
        }
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        filters={[
          {
            key: 'isActive',
            label: 'Status',
            value: query.isActive,
            onChange: (isActive) => setFilter({ isActive }),
            options: [
              { value: '', label: 'Any status' },
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Inactive' },
            ],
          },
        ]}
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
  const addSchoolStop = useMutation(() => routesApi.ensureSchoolStop(routeId));

  const move = async (index, direction) => {
    const stops = [...(route?.stops ?? [])];
    const target = index + direction;
    if (target < 0 || target >= stops.length) return;

    [stops[index], stops[target]] = [stops[target], stops[index]];

    const result = await reorder.run(stops.map((s) => s._id));
    if (result.ok) reload();
    else dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  /*
   * The school, as a stop on this route.
   *
   * A run is a loop: it leaves the campus, collects children, and ends back
   * at the campus. Typing the school in by hand as just another stop is how
   * routes end up with two of them, or with the gate in the wrong place, so
   * the campus the school already recorded is copied in instead. Asking
   * twice changes nothing — the server refuses a second school stop.
   */
  const putSchoolOnRoute = async () => {
    const result = await addSchoolStop.run();

    if (result.ok) {
      dispatch(addToast({ message: 'The school was added as a stop.', variant: 'success' }));
      reload();
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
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
        <CardHeader
          title="Stops"
          description="In the order the bus visits them."
          action={
            !route.stops.some((stop) => stop.isSchool) &&
            can(P.STOP_CREATE) && (
              <Button
                size="sm"
                variant="secondary"
                icon={School}
                loading={addSchoolStop.loading}
                onClick={putSchoolOnRoute}
              >
                Add the school stop
              </Button>
            )
          }
        />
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
                      <ActionIcon
                        intent="view"
                        icon={ArrowUp}
                        label={`Move ${stop.name} earlier`}
                        disabled={index === 0 || reorder.loading}
                        onClick={() => move(index, -1)}
                      />
                      <ActionIcon
                        intent="view"
                        icon={ArrowDown}
                        label={`Move ${stop.name} later`}
                        disabled={index === route.stops.length - 1 || reorder.loading}
                        onClick={() => move(index, 1)}
                      />
                      <ActionIcon
                        intent="delete"
                        icon={Trash2}
                        label={`Remove ${stop.name}`}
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

export default RoutesPage;
