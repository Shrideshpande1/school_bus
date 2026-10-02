import { useCallback, useState } from 'react';
import { Bus as BusIcon, Plus, Pencil } from 'lucide-react';

import { buses as busesApi } from '../../api/resources.js';
import { useList, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Button,
  DataTable,
  NameCell,
  PageHeader,
  RowActions,
  StatusBadge,
  Badge,
} from '../../components/ui/index.js';
import { BusFormModal } from './BusFormModal.jsx';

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
    { key: 'status', header: 'Status', render: (bus) => <StatusBadge status={bus.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (bus) =>
        can(P.BUS_UPDATE) && (
          <RowActions>
            <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditing(bus)}>
              Edit
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Buses"
        description="School-owned and contracted vehicles"
        action={
          can(P.BUS_CREATE) && (
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add bus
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
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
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
