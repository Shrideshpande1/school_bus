import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { Plus, Pencil } from 'lucide-react';
import { format } from 'date-fns';

import { contractors as contractorsApi } from '../../api/resources.js';
import { useList, useMutation, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Button,
  DataTable,
  Input,
  Drawer,
  NameCell,
  PageHeader,
  RowActions,
  StatusBadge,
} from '../../components/ui/index.js';

const schema = z.object({
  name: z.string().trim().min(2, 'Required').max(160),
  legalName: z.string().trim().max(200).optional(),
  contactPerson: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.union([z.string().trim().email('Enter a valid email address.'), z.literal('')]).optional(),
  contractStartsOn: z.string().optional(),
  contractEndsOn: z.string().optional(),
  notes: z.string().max(2000).optional(),
});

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
            <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditing(c)}>
              Edit
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Contractors"
        description="Transport vendors operating buses for this school"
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

function ContractorFormModal({ contractor, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(contractor?._id);

  /** `<input type="date">` wants YYYY-MM-DD; the API returns ISO. */
  const asDateInput = (value) => (value ? String(value).slice(0, 10) : '');

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: contractor?.name ?? '',
      legalName: contractor?.legalName ?? '',
      contactPerson: contractor?.contactPerson ?? '',
      phone: contractor?.phone ?? '',
      email: contractor?.email ?? '',
      contractStartsOn: asDateInput(contractor?.contractStartsOn),
      contractEndsOn: asDateInput(contractor?.contractEndsOn),
      notes: contractor?.notes ?? '',
    },
  });

  const save = useMutation((values) => {
    // Empty strings would fail date and email validation server-side.
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    return isEdit ? contractorsApi.update(contractor._id, payload) : contractorsApi.create(payload);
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
      title={isEdit ? `Edit ${contractor.name}` : 'Add a contractor'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add contractor'}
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
        <Input
          label="Legal name"
          hint="If it differs from the name your staff use."
          error={errors.legalName?.message}
          {...register('legalName')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Contact person" error={errors.contactPerson?.message} {...register('contactPerson')} />
          <Input label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />
        </div>

        <Input label="Email" type="email" error={errors.email?.message} {...register('email')} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Contract starts"
            type="date"
            error={errors.contractStartsOn?.message}
            {...register('contractStartsOn')}
          />
          <Input
            label="Contract ends"
            type="date"
            error={errors.contractEndsOn?.message}
            {...register('contractEndsOn')}
          />
        </div>
      </form>
    </Drawer>
  );
}

export default ContractorsPage;
