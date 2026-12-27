import { useCallback, useEffect, useState } from 'react';
import { Plus, Bus as BusIcon, Pencil, History, Upload } from 'lucide-react';

import {
  students as studentsApi,
  classes as classesApi,
  assignments as assignmentsApi,
} from '../../api/resources.js';
import { useList, useRecord, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  ActionIcon,
  Button,
  DataTable,
  Input,
  Drawer,
  NameCell,
  RowActions,
  Select,
  StatusBadge,
  Checkbox,
} from '../../components/ui/index.js';
import { StudentFormModal } from './StudentFormModal.jsx';
import { AssignTransportModal } from './AssignTransportModal.jsx';
import { TransportHistoryModal } from './TransportHistoryModal.jsx';
import { ImportStudentsDrawer } from './ImportStudentsDrawer.jsx';

export function StudentsPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const [assigning, setAssigning] = useState(null);
  const [viewingHistory, setViewingHistory] = useState(null);
  const [classOptions, setClassOptions] = useState([]);
  const [importing, setImporting] = useState(false);

  const debouncedSearch = useDebounced(search);

  useEffect(() => {
    classesApi
      .list({ limit: 100 })
      .then(({ data }) =>
        setClassOptions(data.map((c) => ({ value: c._id, label: c.name, sections: c.sections ?? [] }))),
      )
      .catch(() => setClassOptions([]));
  }, []);

  const fetcher = useCallback(
    (query) => studentsApi.list({ ...query, q: debouncedSearch, classId: classFilter || undefined }),
    [debouncedSearch, classFilter],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'name',
      sortKey: 'lastName',
      header: 'Student',
      render: (s) => (
        <NameCell title={`${s.firstName} ${s.lastName ?? ''}`.trim()} subtitle={s.admissionNumber} />
      ),
    },
    {
      key: 'class',
      header: 'Class',
      render: (s) => {
        const section = s.classId?.sections?.find((sec) => String(sec._id) === String(s.sectionId));
        return (
          <span className="text-gray-700 dark:text-gray-300">
            {s.classId?.name ?? '—'}
            {section ? `-${section.name}` : ''}
          </span>
        );
      },
    },
    {
      key: 'transport',
      header: 'Transport',
      render: (s) =>
        s.usesTransport ? (
          <Badge tone="info">Uses transport</Badge>
        ) : (
          <span className="text-sm text-gray-500 dark:text-gray-400">Not travelling</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      hideOnMobile: true,
      render: (s) => <StatusBadge status={s.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (s) => (
        <RowActions>
          {can(P.ASSIGNMENT_VIEW) && (
            <ActionIcon
              intent="view"
              icon={History}
              label={`Transport history for ${s.firstName}`}
              onClick={() => setViewingHistory(s)}
            />
          )}
          {can(P.ASSIGNMENT_CREATE) && s.usesTransport && (
            <ActionIcon
              intent="manage"
              icon={BusIcon}
              label={`Assign a bus to ${s.firstName}`}
              onClick={() => setAssigning(s)}
            />
          )}
          {can(P.STUDENT_UPDATE) && (
            <ActionIcon
              intent="edit"
              icon={Pencil}
              label={`Edit ${s.firstName}`}
              onClick={() => setEditing(s)}
            />
          )}
        </RowActions>
      ),
    },
  ];

  /**
   * The create actions live in the table's toolbar — they act on the list.
   *
   * Import sits beside Add rather than behind a menu, because the day it is
   * wanted is the day the school has no students at all and is looking for
   * exactly this. It costs `student.create` like the form does: it is the
   * same act, done four hundred times.
   */
  const addButton = can(P.STUDENT_CREATE) && (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="secondary" icon={Upload} onClick={() => setImporting(true)}>
        Import
      </Button>
      <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
        Add student
      </Button>
    </div>
  );

  return (
    <div className="space-y-3">
      {can(P.ASSIGNMENT_VIEW) && <StopDistances />}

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
        searchPlaceholder="Search by name or admission number"
        filters={[
          {
            key: 'classId',
            label: 'Class',
            value: classFilter,
            onChange: setClassFilter,
            options: [
              { value: '', label: 'All classes' },
              ...classOptions.map(({ value, label }) => ({ value, label })),
            ],
          },
          {
            key: 'usesTransport',
            label: 'Transport',
            value: query.usesTransport,
            onChange: (usesTransport) => setFilter({ usesTransport }),
            options: [
              { value: '', label: 'Any transport' },
              { value: 'true', label: 'Uses transport' },
              { value: 'false', label: 'Not travelling' },
            ],
          },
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
        emptyTitle={search || classFilter ? 'No students match' : 'No students yet'}
        emptyDescription={
          search || classFilter
            ? 'Try a different name, admission number or class.'
            : 'Add students, then assign them to a bus and a stop.'
        }
        emptyAction={
          !search &&
          !classFilter &&
          can(P.STUDENT_CREATE) && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button icon={Plus} onClick={() => setEditing({})}>
                Add student
              </Button>
              {/* An empty roll is exactly when a spreadsheet is the answer. */}
              <Button variant="secondary" icon={Upload} onClick={() => setImporting(true)}>
                Import from a spreadsheet
              </Button>
            </div>
          )
        }
      />

      {editing && (
        <StudentFormModal
          student={editing._id ? editing : null}
          classOptions={classOptions}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {assigning && (
        <AssignTransportModal
          student={assigning}
          onClose={() => setAssigning(null)}
          onSaved={() => {
            setAssigning(null);
            reload();
          }}
        />
      )}

      {viewingHistory && (
        <TransportHistoryModal student={viewingHistory} onClose={() => setViewingHistory(null)} />
      )}

      {importing && (
        <ImportStudentsDrawer onClose={() => setImporting(false)} onImported={reload} />
      )}
    </div>
  );
}


/**
 * Children sitting a long way from the stop they were given.
 *
 * Nothing else in the product ever revisits an assignment. It is made once,
 * by somebody reading a list of stop names, and from then on it is simply
 * what happens every morning — so a child put two kilometres from home stays
 * there until a parent complains. This is the one place that asks the
 * question, and it asks it of the whole school at once.
 *
 * Children with no address are named beside them rather than left out: an
 * empty address is the reason the rest cannot be checked.
 */
function StopDistances() {
  const fetch = useCallback(() => assignmentsApi.stopDistances(), []);
  const { data, error } = useRecord(fetch, 'stop-distances');

  // Quiet on failure: this is a hint about the list below, not the list.
  if (error || !data) return null;
  if (data.far.length === 0 && data.unlocated.length === 0) return null;

  const km = (metres) =>
    metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`;

  return (
    <div className="space-y-2">
      {data.far.length > 0 && (
        <Alert
          variant="warning"
          title={`${data.far.length} child${data.far.length === 1 ? '' : 'ren'} far from their stop`}
        >
          <p>
            Further than {km(data.farMeters)} from the address on record. Worth a look — it is
            usually the wrong stop, occasionally the wrong address.
          </p>

          <ul className="mt-2 space-y-0.5 text-sm">
            {data.far.slice(0, 8).map((row) => (
              <li key={row.studentId}>
                {row.name} · {row.stop?.name ?? 'no stop'} · {km(row.distanceMeters)}
              </li>
            ))}
            {data.far.length > 8 && <li>and {data.far.length - 8} more</li>}
          </ul>
        </Alert>
      )}

      {data.unlocated.length > 0 && (
        <Alert
          variant="info"
          title={`${data.unlocated.length} travelling child${data.unlocated.length === 1 ? '' : 'ren'} with no home address`}
        >
          Their stop cannot be checked against anything. Add an address on the child’s record,
          or on the parent’s, and it is used from then on.
        </Alert>
      )}
    </div>
  );
}

export default StudentsPage;
