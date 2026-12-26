import { useCallback, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { AlertTriangle, Megaphone, Plus, Send, Trash2 } from 'lucide-react';

import { platform as platformApi } from '../../api/resources.js';
import { useList, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DataTable,
  Drawer,
  Input,
  LoadingState,
  NameCell,
  Select,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Platform broadcasts (`SA-13`, `SA-23`).
 *
 * One wording, written once, delivered into every selected school as an
 * ordinary announcement of that school's own. There is no shared cross-tenant
 * announcement to read — `models/PlatformBroadcast.js` explains why
 * `Announcement.schoolId` stayed required and this fans out instead.
 *
 * ## Two steps, because this is the widest write in the product
 *
 * Saving a draft reaches nobody. Sending it writes a document into every
 * selected tenant and puts a notification in front of every person in the
 * addressed group — and because each copy is a separate document with its own
 * receipts, there is nothing downstream that would undo or collapse it. So
 * the send is a confirmation of its own, it names the number of schools out
 * loud, and the server refuses a second one.
 *
 * ## What the result screen is for
 *
 * "We told everybody" is a claim somebody will have to check. A partial
 * delivery is the normal case rather than an error — a school with no crew
 * enrolled, addressed to crew — so the outcome is shown per school, with the
 * reason, instead of being averaged into a single tick.
 */
const STATUS_TONE = {
  DRAFT: 'idle',
  SENT: 'ok',
  PARTIAL: 'warn',
  FAILED: 'danger',
};

const STATUS_LABEL = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIAL: 'Partly delivered',
  FAILED: 'Not delivered',
};

export function BroadcastsTab({ tabBar }) {
  const [composing, setComposing] = useState(null);
  const [viewing, setViewing] = useState(null);

  const fetcher = useCallback((query) => platformApi.broadcasts(query), []);
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'title',
      header: 'Broadcast',
      render: (b) => (
        <NameCell
          title={b.title}
          subtitle={`${b.audience?.join(', ') ?? ''} · ${b.targetAll ? 'every school' : `${b.schoolIds?.length ?? 0} schools`}`}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (b) => <Badge tone={STATUS_TONE[b.status] ?? 'idle'}>{STATUS_LABEL[b.status]}</Badge>,
    },
    {
      key: 'reach',
      header: 'Reached',
      render: (b) =>
        b.status === 'DRAFT' ? (
          <span className="text-gray-400">—</span>
        ) : (
          <span className="tabular-nums">
            {b.schoolsReached} {b.schoolsReached === 1 ? 'school' : 'schools'}
            <span className="text-gray-500 dark:text-gray-400">
              {' · '}
              {b.recipientCount} {b.recipientCount === 1 ? 'person' : 'people'}
            </span>
            {b.schoolsFailed > 0 && (
              <span className="ml-2 text-status-warn">{b.schoolsFailed} failed</span>
            )}
          </span>
        ),
    },
    {
      key: 'when',
      header: 'Sent',
      render: (b) =>
        b.sentAt ? (
          format(new Date(b.sentAt), 'd MMM yyyy HH:mm')
        ) : (
          <span className="text-gray-400">Not sent</span>
        ),
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onRowClick={(b) => setViewing(b.publicId)}
        {...tabBar}
        actions={
          <Button size="sm" icon={Plus} onClick={() => setComposing({})}>
            New broadcast
          </Button>
        }
        filters={[
          {
            key: 'status',
            label: 'Status',
            value: query.status,
            onChange: (status) => setFilter({ status }),
            options: [
              { value: '', label: 'Any status' },
              { value: 'DRAFT', label: 'Draft' },
              { value: 'SENT', label: 'Sent' },
              { value: 'PARTIAL', label: 'Partly delivered' },
              { value: 'FAILED', label: 'Not delivered' },
            ],
          },
        ]}
        emptyTitle="No broadcasts yet"
        emptyDescription="A broadcast says one thing to several schools at once. Each school receives it as an announcement of its own."
        emptyAction={
          <Button icon={Plus} onClick={() => setComposing({})}>
            New broadcast
          </Button>
        }
      />

      {composing && (
        <ComposeDrawer
          onClose={() => setComposing(null)}
          onSaved={(publicId) => {
            setComposing(null);
            reload();
            setViewing(publicId);
          }}
        />
      )}

      {viewing && (
        <BroadcastDrawer
          publicId={viewing}
          onClose={() => setViewing(null)}
          onChanged={reload}
        />
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */

const AUDIENCES = [
  { value: 'STAFF', label: 'School office' },
  { value: 'TEACHERS', label: 'Teachers' },
  { value: 'CREW', label: 'Drivers and caretakers' },
  { value: 'PARENTS', label: 'Parents' },
  { value: 'EVERYONE', label: 'Everyone at the school' },
];

/**
 * Write one.
 *
 * The audience offers only the broad role groups. Classes and buses are
 * missing on purpose: they name ids that exist in one school and mean
 * nothing in the next, so "class 5" would address a different class in every
 * tenant, or none at all.
 */
function ComposeDrawer({ onClose, onSaved }) {
  const dispatch = useDispatch();

  const [form, setForm] = useState({
    title: '',
    body: '',
    audience: ['STAFF'],
    priority: 'NORMAL',
    targetAll: true,
    schoolIds: [],
    requiresAcknowledgement: false,
  });

  const [schools, setSchools] = useState([]);
  const [targets, setTargets] = useState(null);

  const { run: save, loading, error } = useMutation(platformApi.createBroadcast);

  useEffect(() => {
    platformApi
      .schools({ limit: 100 })
      .then(({ data }) => setSchools(data))
      .catch(() => setSchools([]));
  }, []);

  /*
   * Asked of the server, not computed here, and asked again whenever the
   * selection changes. "Every school" means every school that is operating
   * *now*, which is a question only the server can answer honestly.
   */
  useEffect(() => {
    let live = true;

    platformApi
      .broadcastTargets({ targetAll: form.targetAll, schoolIds: form.schoolIds })
      .then((list) => live && setTargets(list))
      .catch(() => live && setTargets(null));

    return () => {
      live = false;
    };
  }, [form.targetAll, form.schoolIds]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const toggleAudience = (value) =>
    set({
      audience: form.audience.includes(value)
        ? form.audience.filter((a) => a !== value)
        : [...form.audience, value],
    });

  const submit = async () => {
    const created = await save({
      title: form.title.trim(),
      body: form.body.trim(),
      audience: form.audience,
      priority: form.priority,
      targetAll: form.targetAll,
      schoolIds: form.targetAll ? [] : form.schoolIds,
      requiresAcknowledgement: form.requiresAcknowledgement,
    });

    if (created) {
      dispatch(addToast({ variant: 'success', message: 'Draft saved. Nothing has been sent yet.' }));
      onSaved(created.publicId);
    }
  };

  const ready = form.title.trim() && form.body.trim() && form.audience.length > 0;

  return (
    <Drawer
      open
      onClose={onClose}
      title="New broadcast"
      description="Saved as a draft. Nothing reaches a school until you send it."
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready} loading={loading} onClick={submit}>
            Save draft
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <Alert variant="error">{error.message}</Alert>}

        <Input
          label="Title"
          value={form.title}
          maxLength={160}
          onChange={(e) => set({ title: e.target.value })}
        />

        <Textarea
          label="Message"
          rows={6}
          value={form.body}
          maxLength={4000}
          onChange={(e) => set({ body: e.target.value })}
        />

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-200">
            Who hears it, inside each school
          </legend>

          <div className="space-y-1">
            {AUDIENCES.map((a) => (
              <Checkbox
                key={a.value}
                label={a.label}
                checked={form.audience.includes(a.value)}
                onChange={() => toggleAudience(a.value)}
              />
            ))}
          </div>

          {/*
            Why there is no "class 5" here. Worth saying on the screen rather
            than leaving an operator to wonder where the option went.
          */}
          <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
            Classes and buses cannot be addressed from here — they name one school&rsquo;s own
            records, which mean nothing in the next.
          </p>
        </fieldset>

        <Select
          label="Priority"
          value={form.priority}
          onChange={(e) => set({ priority: e.target.value })}
          options={[
            { value: 'NORMAL', label: 'Normal' },
            { value: 'HIGH', label: 'High' },
            { value: 'URGENT', label: 'Urgent' },
          ]}
        />

        <Checkbox
          label="Ask each recipient to confirm they have read it"
          checked={form.requiresAcknowledgement}
          onChange={(e) => set({ requiresAcknowledgement: e.target.checked })}
        />

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-200">
            Which schools
          </legend>

          <Select
            value={form.targetAll ? 'all' : 'some'}
            onChange={(e) => set({ targetAll: e.target.value === 'all' })}
            options={[
              { value: 'all', label: 'Every school that is operating' },
              { value: 'some', label: 'Choose schools' },
            ]}
          />

          {!form.targetAll && (
            <div className="mt-2 max-h-56 space-y-1 overflow-auto rounded border border-gray-200 p-2 dark:border-gray-700">
              {schools.map((s) => (
                <Checkbox
                  key={s._id}
                  label={`${s.name} · ${s.status.toLowerCase()}`}
                  checked={form.schoolIds.includes(s._id)}
                  onChange={() =>
                    set({
                      schoolIds: form.schoolIds.includes(s._id)
                        ? form.schoolIds.filter((id) => id !== s._id)
                        : [...form.schoolIds, s._id],
                    })
                  }
                />
              ))}
            </div>
          )}

          {targets && (
            <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              This would reach <strong>{targets.length}</strong>{' '}
              {targets.length === 1 ? 'school' : 'schools'}. Suspended and cancelled schools are
              never included.
            </p>
          )}
        </fieldset>
      </div>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Read one, send one, and see what happened to each school.
 *
 * The send button is deliberately not the primary action until the operator
 * has seen the wording and the school count on this screen — it is the widest
 * write in the product and there is no undo for it.
 */
function BroadcastDrawer({ publicId, onClose, onChanged }) {
  const dispatch = useDispatch();
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRecord(await platformApi.broadcast(publicId));
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [publicId]);

  useEffect(() => {
    load();
  }, [load]);

  const send = async () => {
    setBusy(true);
    try {
      const sent = await platformApi.sendBroadcast(publicId);
      setRecord(sent);
      setConfirming(false);
      onChanged?.();

      dispatch(
        addToast({
          variant: sent.schoolsFailed > 0 ? 'warning' : 'success',
          message: `Delivered to ${sent.schoolsReached} of ${sent.schoolsReached + sent.schoolsFailed} schools.`,
        }),
      );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await platformApi.deleteBroadcast(publicId);
      onChanged?.();
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const isDraft = record?.status === 'DRAFT';

  return (
    <Drawer
      open
      onClose={onClose}
      title={record?.title ?? 'Broadcast'}
      description={record ? STATUS_LABEL[record.status] : undefined}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          {isDraft ? (
            <Button variant="ghost" icon={Trash2} onClick={remove} disabled={busy}>
              Delete draft
            </Button>
          ) : (
            <span />
          )}

          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {isDraft && !confirming && (
              <Button icon={Send} onClick={() => setConfirming(true)}>
                Send
              </Button>
            )}
          </div>
        </div>
      }
    >
      {loading && <LoadingState label="Loading the broadcast…" />}
      {error && <Alert variant="error">{error.message}</Alert>}

      {record && (
        <div className="space-y-4">
          {/*
            The confirmation names the number out loud. A send writes into
            every one of these tenants and cannot be taken back.
          */}
          {confirming && (
            <Alert variant="warning" title="This cannot be undone">
              <p>
                Each school receives this as an announcement of its own, and everyone in the
                addressed group is notified. There is no way to recall it.
              </p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" icon={Send} loading={busy} onClick={send}>
                  Send it now
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>
                  Not yet
                </Button>
              </div>
            </Alert>
          )}

          <section className="rounded border border-gray-200 p-3 dark:border-gray-700">
            <p className="whitespace-pre-wrap text-sm text-gray-800 dark:text-gray-100">
              {record.body}
            </p>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Addressed to {record.audience?.join(', ')}
              {record.requiresAcknowledgement && ' · acknowledgement requested'}
            </p>
          </section>

          {record.status !== 'DRAFT' && (
            <>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                <Figure label="Schools reached" value={record.schoolsReached} />
                <Figure label="People notified" value={record.recipientCount} />
                <Figure label="Schools failed" value={record.schoolsFailed} warn />
              </dl>

              <section>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  What happened in each school
                </h3>

                <ul className="divide-y divide-gray-100 rounded border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                  {(record.deliveries ?? []).map((d) => (
                    <li
                      key={String(d.schoolId)}
                      className="flex items-center gap-3 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 truncate text-gray-900 dark:text-gray-100">
                        {d.schoolName}
                      </span>

                      {d.announcementId ? (
                        <span className="shrink-0 tabular-nums text-gray-500 dark:text-gray-400">
                          {d.recipientCount} notified
                        </span>
                      ) : (
                        <span className="flex min-w-0 shrink items-center gap-1 text-status-warn">
                          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{d.failureReason}</span>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          {isDraft && (
            <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <Megaphone className="size-3.5" aria-hidden="true" />
              Nothing has been sent. No school can see this yet.
            </p>
          )}
        </div>
      )}
    </Drawer>
  );
}

function Figure({ label, value, warn }) {
  return (
    <div className="rounded border border-gray-200 p-2.5 dark:border-gray-700">
      <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
      <dd
        className={`mt-0.5 text-lg font-semibold tabular-nums ${
          warn && value > 0 ? 'text-status-warn' : 'text-gray-900 dark:text-gray-100'
        }`}
      >
        {value ?? 0}
      </dd>
    </div>
  );
}

export default BroadcastsTab;
