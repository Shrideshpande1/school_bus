import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Inbox, ShieldAlert } from 'lucide-react';

import { complaints as complaintsApi, users as usersApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Badge,
  Button,
  Card,
  CardBody,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  StatCard,
  Textarea,
} from '../../components/ui/index.js';
import { ComplaintThread } from './ComplaintThread.jsx';
import {
  categoryIcon,
  CATEGORY_LABEL,
  CATEGORIES,
  KIND_LABEL,
  NEXT_STATUSES,
  STATUS_LABEL,
  STATUS_TONE,
  STATUSES,
  isOverdue,
} from './complaintLook.js';

/**
 * The queue (`SC-30`), and a teacher's own list (`TE-07`).
 *
 * One screen, because it is one collection and the server decides what each
 * caller is shown. A teacher opening it sees what was addressed to them and
 * the handling controls are absent — they hold `complaint.respond` and not
 * `complaint.manage`, which is the same distinction the API makes.
 *
 * Sorted oldest-open-first by the server: a queue worked newest-first is a
 * queue where the oldest complaint is never reached.
 */
export function ComplaintsPage() {
  const { can } = usePermission();
  const manages = can(P.COMPLAINT_MANAGE);

  const [filters, setFilters] = useState({ status: '', category: '', overdue: '' });
  const [open, setOpen] = useState(null);

  const query = useMemo(
    () => ({
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.overdue ? { overdue: true } : {}),
    }),
    [filters],
  );

  const fetcher = useCallback(
    () => Promise.all([complaintsApi.list(query), complaintsApi.summary()]),
    [query],
  );

  const { data, loading, error, reload } = useRecord(fetcher, JSON.stringify(query));

  /*
   * Only the *first* load blanks the screen.
   *
   * Replying reloads the list behind the open thread, and returning a spinner
   * for that unmounted the drawer along with everything else — the thread
   * vanished mid-conversation and whatever had been typed into the reply box
   * went with it. A refresh keeps what is on screen until it has something
   * better to show.
   */
  if (loading && !data) return <LoadingState label="Loading the queue…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const [items = [], summary = {}] = data ?? [];
  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="space-y-4">
      {manages && (
        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Open" value={summary.open ?? 0} />
          <StatCard label="Overdue" value={summary.overdue ?? 0} tone={summary.overdue ? 'warn' : undefined} />
          <StatCard label="Unassigned" value={summary.unassigned ?? 0} />
          <StatCard label="Safety" value={summary.safety ?? 0} tone={summary.safety ? 'danger' : undefined} />
        </div>
      )}

      <Card>
        <CardBody className="flex flex-wrap items-end gap-3 py-3">
          <Select
            label="Status"
            placeholder="Any"
            options={STATUSES}
            value={filters.status}
            onChange={set('status')}
            wrapperClassName="w-44"
          />
          <Select
            label="About"
            placeholder="Anything"
            options={CATEGORIES}
            value={filters.category}
            onChange={set('category')}
            wrapperClassName="w-56"
          />
          <Select
            label="Due"
            placeholder="Any"
            options={[{ value: 'overdue', label: 'Overdue only' }]}
            value={filters.overdue}
            onChange={set('overdue')}
            wrapperClassName="w-40"
          />
        </CardBody>
      </Card>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Inbox}
            title="Nothing waiting"
            description="Queries and complaints raised by parents land here, oldest first."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((complaint) => (
            <li key={complaint.publicId}>
              <Row complaint={complaint} onOpen={() => setOpen(complaint)} />
            </li>
          ))}
        </ul>
      )}

      {open && (
        <Drawer
          open
          onClose={() => setOpen(null)}
          title={open.subject}
          description={`${KIND_LABEL[open.kind] ?? 'Query'} from ${open.raisedByName ?? 'a parent'}`}
          size="lg"
        >
          <div className="space-y-5">
            {manages && (
              <Handling
                complaint={open}
                onChanged={(updated) => {
                  setOpen(updated);
                  reload();
                }}
              />
            )}

            <ComplaintThread
              complaint={open}
              onChanged={(updated) => {
                setOpen(updated);
                reload();
              }}
            />
          </div>
        </Drawer>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Row({ complaint, onOpen }) {
  const Icon = categoryIcon(complaint.category);
  const late = isOverdue(complaint);

  return (
    <Card>
      <CardBody className="p-0">
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full items-start gap-3 p-3 text-left transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/40"
        >
          <span
            className={clsx(
              'mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg',
              complaint.isSafety
                ? 'bg-status-danger-bg text-status-danger dark:bg-status-danger-bg-dk'
                : 'bg-brand-50 text-brand-600 dark:bg-brand-900/40 dark:text-brand-300',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {complaint.subject}
              </span>
              <Badge tone={STATUS_TONE[complaint.status] ?? 'idle'}>
                {STATUS_LABEL[complaint.status] ?? complaint.status}
              </Badge>
              {complaint.isSafety && (
                <Badge tone="danger">
                  <ShieldAlert className="size-3" aria-hidden="true" />
                  Safety
                </Badge>
              )}
              {late && <Badge tone="warn">Overdue</Badge>}
            </span>

            <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
              {complaint.raisedByName ?? 'A parent'} ·{' '}
              {CATEGORY_LABEL[complaint.category] ?? complaint.category}
              {complaint.studentId
                ? ` · ${complaint.studentId.firstName} ${complaint.studentId.lastName ?? ''}`.trimEnd()
                : ''}
              {complaint.raisedAt
                ? ` · ${format(new Date(complaint.raisedAt), 'd MMM yyyy')}`
                : ''}
              {complaint.assignedTo?.fullName ? ` · ${complaint.assignedTo.fullName}` : ''}
            </span>
          </span>
        </button>
      </CardBody>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The office's controls.
 *
 * The status dropdown offers only the moves the server would accept, from the
 * same table it uses. Offering a move only to have it refused teaches people
 * to distrust the screen.
 */
function Handling({ complaint, onChanged }) {
  const dispatch = useDispatch();

  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [assignee, setAssignee] = useState('');
  const [staff, setStaff] = useState([]);

  const move = useMutation(() => complaintsApi.setStatus(complaint.publicId, status, note || undefined));
  const assign = useMutation(() => complaintsApi.assign(complaint.publicId, assignee));
  const refile = useMutation((category) => complaintsApi.recategorise(complaint.publicId, category));

  const loadStaff = useCallback(() => {
    if (staff.length) return;
    usersApi
      .list({ limit: 100 })
      .then((res) => setStaff(res.data ?? []))
      .catch(() => setStaff([]));
  }, [staff.length]);

  const next = NEXT_STATUSES[complaint.status] ?? [];

  /*
   * The server refuses to resolve a safety complaint without a note. Saying so
   * before the button is pressed is the difference between a form that guides
   * and a form that rejects.
   */
  const needsNote = complaint.isSafety && status === 'RESOLVED' && !note.trim();

  const run = async (mutation, successMessage, after) => {
    const result = await mutation();
    dispatch(
      addToast(
        result.ok
          ? { message: successMessage, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      after?.();
      onChanged?.(result.data);
    }
  };

  return (
    <div className="space-y-3 rounded border border-gray-200 p-3 dark:border-gray-700">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Handling
      </h3>

      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Move to"
          placeholder={next.length ? 'Choose' : 'Nothing further'}
          options={next.map((value) => ({ value, label: STATUS_LABEL[value] ?? value }))}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          disabled={next.length === 0}
          wrapperClassName="w-48"
        />
        <Button
          size="sm"
          disabled={!status || needsNote}
          loading={move.loading}
          onClick={() => run(move.run, `Moved to ${STATUS_LABEL[status] ?? status}.`, () => setStatus(''))}
        >
          Apply
        </Button>
      </div>

      {status === 'RESOLVED' && (
        <Textarea
          label="What was decided"
          rows={2}
          required={complaint.isSafety}
          hint={
            complaint.isSafety
              ? 'Required: this is a safety record and is kept.'
              : 'Shown to the parent with the answer.'
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}

      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Assign to"
          placeholder="Nobody"
          options={staff.map((u) => ({ value: String(u._id), label: u.fullName }))}
          value={assignee}
          onFocus={loadStaff}
          onChange={(e) => setAssignee(e.target.value)}
          wrapperClassName="w-56"
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={!assignee}
          loading={assign.loading}
          onClick={() => run(assign.run, 'Assigned.')}
        >
          Assign
        </Button>
      </div>

      <Select
        label="Re-file as"
        hint="A safety record stays one, whatever it is re-filed as."
        options={CATEGORIES}
        value={complaint.category}
        onChange={(e) => run(() => refile.run(e.target.value), 'Re-filed.')}
        wrapperClassName="w-56"
      />
    </div>
  );
}

export default ComplaintsPage;
