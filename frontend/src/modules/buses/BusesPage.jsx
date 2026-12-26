import { useCallback, useState } from 'react';
import { Bus as BusIcon, CircleCheck, FileText, Pencil, Plus, Radio, ShipWheel, Smartphone, Users, Wrench } from 'lucide-react';

import { buses as busesApi } from '../../api/resources.js';
import { useList, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  ActionIcon,
  Button,
  DataTable,
  NameCell,
  RowActions,
  StatusBadge,
  Badge,
} from '../../components/ui/index.js';
import { BusFormModal } from './BusFormModal.jsx';
import { BusDevicesDrawer } from './BusDevicesDrawer.jsx';
import { AssignCrewDrawer } from './AssignCrewDrawer.jsx';
import { OwnerFilesDrawer } from '../files/OwnerFilesDrawer.jsx';

/**
 * Fleet list.
 *
 * Seat usage is shown inline rather than behind a click, because "has this bus
 * room for another child" is the question the page is usually open to answer.
 * It is coloured only when it matters — a nearly full bus — so the common case
 * stays quiet.
 */
export function BusesPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [devicesFor, setDevicesFor] = useState(null);
  const [filesFor, setFilesFor] = useState(null);
  /** The bus whose usual driver and caretaker we are setting, if any. */
  const [crewFor, setCrewFor] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback((query) => busesApi.list({ ...query, q: debouncedSearch }), [debouncedSearch]);
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'bus',
      sortKey: 'fleetNumber',
      header: 'Bus',
      render: (bus) => (
        <NameCell
          title={bus.fleetNumber}
          subtitle={[bus.make, bus.model].filter(Boolean).join(' ') || bus.registrationNumber}
        />
      ),
    },
    {
      key: 'registration',
      sortKey: 'registrationNumber',
      header: 'Registration',
      render: (bus) => <span className="font-mono text-sm">{bus.registrationNumber}</span>,
    },
    {
      key: 'ownership',
      header: 'Operated by',
      render: (bus) =>
        bus.ownershipType === 'CONTRACTOR' ? (
          <NameCell title={bus.contractorId?.name ?? 'Contractor'} subtitle="Contractor" />
        ) : (
          <span className="text-gray-600 dark:text-gray-300">School</span>
        ),
    },
    {
      key: 'route',
      header: 'Route',
      hideOnMobile: true,
      render: (bus) =>
        bus.defaultRouteId ? (
          <span className="text-gray-700 dark:text-gray-300">{bus.defaultRouteId.name}</span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">Not assigned</span>
        ),
    },
    {
      key: 'capacity',
      sortKey: 'capacity',
      header: 'Seats',
      render: (bus) => <span className="tabular-nums text-gray-700 dark:text-gray-300">{bus.capacity}</span>,
    },
    {
      key: 'crew',
      sortKey: 'crewMode',
      header: 'Crew',
      hideOnMobile: true,
      /*
       * Shown because it changes who may record attendance on this vehicle,
       * and that is not something an office should have to open a drawer to
       * find out. Two crew is the ordinary case and reads quietly; the vans
       * are the ones worth spotting in a list.
       */
      render: (bus) =>
        bus.crewMode === 'DRIVER_ONLY' ? (
          <span className="text-gray-700 dark:text-gray-300">Driver only</span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">Driver + caretaker</span>
        ),
    },
    {
      key: 'status',
      sortKey: 'status',
      header: 'Status',
      render: (bus) => <StatusBadge status={bus.status} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (bus) => (
        <RowActions>
          {can(P.BUS_UPDATE) && (
            <ActionIcon
              intent="manage"
              icon={ShipWheel}
              label={`Crew for ${bus.fleetNumber}`}
              onClick={() => setCrewFor(bus)}
            />
          )}
          {can(P.DEVICE_VIEW) && (
            <ActionIcon
              intent="manage"
              icon={Smartphone}
              label={`Devices on ${bus.fleetNumber}`}
              onClick={() => setDevicesFor(bus)}
            />
          )}
          {/*
            `SC-22`, `CO-04`. Reached from the vehicle rather than from a
            documents screen: a fitness certificate with no bus attached is
            one nobody will find again.
          */}
          {can(P.FILE_VIEW) && (
            <ActionIcon
              intent="view"
              icon={FileText}
              label={`Documents for ${bus.fleetNumber}`}
              onClick={() => setFilesFor(bus)}
            />
          )}
          {can(P.BUS_UPDATE) && (
            <ActionIcon
              intent="edit"
              icon={Pencil}
              label={`Edit ${bus.fleetNumber}`}
              onClick={() => setEditing(bus)}
            />
          )}
        </RowActions>
      ),
    },
  ];

  /** The shape of the fleet, before a single row is read. */
  const summary = meta?.total
    ? [
        { label: 'Fleet', value: meta.total, tone: 'info', icon: BusIcon },
        {
          label: 'Available',
          value: items.filter((b) => b.status === 'AVAILABLE').length,
          tone: 'ok',
          icon: CircleCheck,
        },
        {
          label: 'On route',
          value: items.filter((b) => b.status === 'IN_TRANSIT').length,
          tone: 'info',
          icon: Radio,
        },
        {
          label: 'Maintenance',
          value: items.filter((b) => b.status === 'MAINTENANCE').length,
          tone: 'warn',
          icon: Wrench,
        },
        {
          label: 'Seats',
          value: items.reduce((sum, b) => sum + (b.capacity ?? 0), 0),
          tone: 'idle',
          icon: Users,
        },
      ]
    : undefined;

  /** The create action lives in the table's toolbar — it acts on the list. */
  const addButton = can(P.BUS_CREATE) && (
    <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
      Add bus
    </Button>
  );

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        summary={summary}
        filters={[
          {
            key: 'status',
            label: 'Status',
            value: query.status,
            onChange: (status) => setFilter({ status }),
            // All six of `BUS_STATUS`, worded as `StatusBadge` words them —
            // a filter that offers four of six quietly hides the other two.
            options: [
              { value: '', label: 'Any status' },
              { value: 'AVAILABLE', label: 'Available' },
              { value: 'ASSIGNED', label: 'Assigned' },
              { value: 'IN_TRANSIT', label: 'On route' },
              { value: 'MAINTENANCE', label: 'Maintenance' },
              { value: 'BREAKDOWN', label: 'Breakdown' },
              { value: 'RETIRED', label: 'Retired' },
            ],
          },
          {
            key: 'ownershipType',
            label: 'Operated by',
            value: query.ownershipType,
            onChange: (ownershipType) => setFilter({ ownershipType }),
            options: [
              { value: '', label: 'Anyone' },
              { value: 'SCHOOL', label: 'School' },
              { value: 'CONTRACTOR', label: 'Contractor' },
            ],
          },
        ]}
        actions={addButton}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search by fleet number or registration"
        emptyTitle={search ? 'No buses match that search' : 'No buses yet'}
        emptyDescription={
          search
            ? 'Try a different fleet number or registration.'
            : 'Add your first vehicle to start building routes and assigning students.'
        }
        emptyAction={
          !search &&
          can(P.BUS_CREATE) && (
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add bus
            </Button>
          )
        }
      />

      {devicesFor && (
        <BusDevicesDrawer bus={devicesFor} onClose={() => setDevicesFor(null)} />
      )}

      {filesFor && (
        <OwnerFilesDrawer
          ownerType="BUS"
          ownerId={filesFor._id}
          ownerLabel={filesFor.fleetNumber}
          visibilityOptions={[
            { value: 'STAFF', label: 'School staff only' },
            { value: 'CONTRACTOR', label: 'The contractor' },
          ]}
          onClose={() => setFilesFor(null)}
        />
      )}

      {crewFor && (
        <AssignCrewDrawer
          bus={crewFor}
          onClose={() => setCrewFor(null)}
          onSaved={() => {
            setCrewFor(null);
            reload();
          }}
        />
      )}

      {editing && (
        <BusFormModal
          bus={editing._id ? editing : null}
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

/** Seat usage across the fleet, shown on the dashboard. */
export function FleetCapacityList({ capacity = [] }) {
  if (capacity.length === 0) return null;

  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-700">
      {capacity.map((bus) => {
        const ratio = bus.capacity > 0 ? bus.assigned / bus.capacity : 0;
        // Only flag what needs attention; a half-empty bus is not news.
        const tone = bus.isFull ? 'danger' : ratio >= 0.9 ? 'warn' : 'idle';

        return (
          <li key={bus.busId} className="flex items-center gap-3 px-4 py-2.5">
            <BusIcon className="size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-gray-100">{bus.fleetNumber}</span>
            <Badge tone={tone}>
              {bus.assigned}/{bus.capacity} seats
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

export default BusesPage;
