import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { Plus, Bus as BusIcon, Pencil, History } from 'lucide-react';

import {
  students as studentsApi,
  classes as classesApi,
  buses as busesApi,
  routes as routesApi,
  assignments as assignmentsApi,
} from '../../api/resources.js';
import { useList, useMutation, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Input,
  Drawer,
  NameCell,
  PageHeader,
  RowActions,
  Select,
  StatusBadge,
  Checkbox,
} from '../../components/ui/index.js';

export function StudentsPage() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const [assigning, setAssigning] = useState(null);
  const [viewingHistory, setViewingHistory] = useState(null);
  const [classOptions, setClassOptions] = useState([]);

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
            <Button variant="ghost" size="sm" icon={History} onClick={() => setViewingHistory(s)}>
              History
            </Button>
          )}
          {can(P.ASSIGNMENT_CREATE) && s.usesTransport && (
            <Button variant="secondary" size="sm" icon={BusIcon} onClick={() => setAssigning(s)}>
              Assign bus
            </Button>
          )}
          {can(P.STUDENT_UPDATE) && (
            <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditing(s)}>
              Edit
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  /** The create action lives in the table's toolbar — it acts on the list. */
  const addButton = can(P.STUDENT_CREATE) && (
    <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
      Add student
    </Button>
  );

  return (
    <div className="space-y-3">
      <PageHeader title="Students" description="Enrolment and transport assignment" />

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
        toolbar={
          <Select
            aria-label="Filter by class"
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            placeholder="All classes"
            options={classOptions.map(({ value, label }) => ({ value, label }))}
            wrapperClassName="min-w-40"
          />
        }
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
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add student
            </Button>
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
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Student form                                                               */
/* -------------------------------------------------------------------------- */

const studentSchema = z.object({
  admissionNumber: z.string().trim().min(1, 'Required').max(40),
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().max(80).optional(),
  classId: z.string().min(1, 'Choose a class'),
  sectionId: z.string().optional(),
  transportInstructions: z.string().max(500).optional(),
  medicalNotes: z.string().max(1000).optional(),
  usesTransport: z.boolean().default(true),
});

function StudentFormModal({ student, classOptions, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(student?._id);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      admissionNumber: student?.admissionNumber ?? '',
      firstName: student?.firstName ?? '',
      lastName: student?.lastName ?? '',
      classId: student?.classId?._id ?? student?.classId ?? '',
      sectionId: student?.sectionId ?? '',
      transportInstructions: student?.transportInstructions ?? '',
      // Never returned by a list; left blank on edit rather than wrongly cleared.
      medicalNotes: '',
      usesTransport: student?.usesTransport ?? true,
    },
  });

  const selectedClassId = watch('classId');
  const sections = classOptions.find((c) => c.value === selectedClassId)?.sections ?? [];

  const save = useMutation((values) => {
    const payload = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    return isEdit ? studentsApi.update(student._id, payload) : studentsApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);
    if (result.ok) {
      dispatch(addToast({ message: `${values.firstName} saved.`, variant: 'success' }));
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
      title={isEdit ? `Edit ${student.firstName}` : 'Add a student'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add student'}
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="First name" required error={errors.firstName?.message} {...register('firstName')} />
          <Input label="Last name" error={errors.lastName?.message} {...register('lastName')} />
        </div>

        <Input
          label="Admission number"
          required
          className="font-mono"
          error={errors.admissionNumber?.message}
          {...register('admissionNumber')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Class"
            required
            placeholder="Choose a class"
            options={classOptions.map(({ value, label }) => ({ value, label }))}
            error={errors.classId?.message}
            {...register('classId')}
          />
          <Select
            label="Section"
            placeholder={sections.length ? 'Choose a section' : 'No sections'}
            options={sections.map((s) => ({ value: s._id, label: s.name }))}
            disabled={sections.length === 0}
            error={errors.sectionId?.message}
            {...register('sectionId')}
          />
        </div>

        <Input
          label="Transport instructions"
          hint='Shown to the caretaker, e.g. "Must be handed to an adult".'
          error={errors.transportInstructions?.message}
          {...register('transportInstructions')}
        />

        <Input
          label="Medical notes"
          hint={
            isEdit
              ? 'Leave blank to keep what is already recorded. Only shown to staff who need it, and access is logged.'
              : 'Allergies or conditions a caretaker would need in an emergency. Access is logged.'
          }
          error={errors.medicalNotes?.message}
          {...register('medicalNotes')}
        />

        <Checkbox
          label="Uses school transport"
          hint="Clear this for a child who makes their own way to school."
          {...register('usesTransport')}
        />
      </form>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Transport assignment                                                       */
/* -------------------------------------------------------------------------- */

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

/**
 * Assign a student to a bus.
 *
 * The warning about replacing an existing assignment is shown rather than
 * implied: reassigning closes the current record and opens a new one, and the
 * person doing it should know the history is being added to rather than edited.
 */
function AssignTransportModal({ student, onClose, onSaved }) {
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

/* -------------------------------------------------------------------------- */
/* History                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Transport history.
 *
 * The visible payoff of effective-dated assignments (ADR-005): every bus this
 * child has travelled on, with the dates, rather than only the current one.
 */
function TransportHistoryModal({ student, onClose }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    studentsApi
      .transportHistory(student._id)
      .then(setHistory)
      .catch((err) => setError(err));
  }, [student._id]);

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Transport history — ${student.firstName}`}
      description="Every assignment, including past ones."
      size="lg"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {error && <Alert variant="error">Could not load the history.</Alert>}
      {!error && history === null && <p className="text-sm text-gray-500 dark:text-gray-400">Loading…</p>}
      {history?.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">No transport has been assigned yet.</p>}

      {history?.length > 0 && (
        <ol className="space-y-3">
          {history.map((a) => (
            <li key={a._id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-gray-900 dark:text-gray-100">
                  {a.busId?.fleetNumber ?? 'Bus'} · {a.routeId?.name ?? 'Route'}
                </p>
                <div className="flex gap-1.5">
                  {a.kind === 'TEMPORARY' && <Badge tone="warn">Temporary</Badge>}
                  <Badge tone={a.effectiveTo ? 'idle' : 'ok'}>{a.effectiveTo ? 'Ended' : 'Current'}</Badge>
                </div>
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {format(new Date(a.effectiveFrom), 'd MMM yyyy')}
                {' → '}
                {a.effectiveTo ? format(new Date(a.effectiveTo), 'd MMM yyyy') : 'ongoing'}
                {a.endedReason ? ` · ${a.endedReason}` : ''}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Drawer>
  );
}

export default StudentsPage;
