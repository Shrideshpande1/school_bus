import { useCallback, useState } from 'react';
import { Plus, Pencil } from 'lucide-react';
import { format } from 'date-fns';

import { contractors as contractorsApi } from '../../api/resources.js';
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
} from '../../components/ui/index.js';
import { ContractorFormModal } from './ContractorFormModal.jsx';

export function ContractorsPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback(
    (query) => contractorsApi.list({ ...query, q: debouncedSearch }),
    [debouncedSearch],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  /** The create action lives in the table's toolbar — it acts on the list. */
  const addButton = can(P.CONTRACTOR_CREATE) && (
    <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
      Add contractor
    </Button>
  );

  const columns = [
    {
      key: 'name',
      sortKey: 'name',
      header: 'Contractor',
      render: (c) => <NameCell title={c.name} subtitle={c.legalName} />,
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (c) => <NameCell title={c.contactPerson ?? '—'} subtitle={c.phone ?? c.email} />,
    },
    {
      key: 'contract',
      sortKey: 'contractEndsOn',
      header: 'Contract ends',
      hideOnMobile: true,
      render: (c) =>
        c.contractEndsOn ? (
          <span className="text-gray-700 dark:text-gray-300">{format(new Date(c.contractEndsOn), 'd MMM yyyy')}</span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">—</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => <StatusBadge status={c.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (c) =>
        can(P.CONTRACTOR_UPDATE) && (
          <RowActions>
            <ActionIcon
              intent="edit"
              icon={Pencil}
              label={`Edit ${c.name}`}
              onClick={() => setEditing(c)}
            />
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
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
        actions={addButton}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search contractors"
        emptyTitle="No contractors yet"
        emptyDescription="Add a vendor if some of your buses are operated under contract. School-owned buses do not need one."
        emptyAction={
          can(P.CONTRACTOR_CREATE) && (
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add contractor
            </Button>
          )
        }
      />

      {editing && (
        <ContractorFormModal
          contractor={editing._id ? editing : null}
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

export default ContractorsPage;
