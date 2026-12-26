import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import clsx from 'clsx';
import { Send, Users } from 'lucide-react';

import {
  announcements as announcementsApi,
  classes as classesApi,
  buses as busesApi,
} from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Field,
  Input,
  Select,
  Spinner,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Writing an announcement.
 *
 * The audience picker is the part that needed care. It composes a *rule* —
 * "all parents", "these two classes", "the crew of this bus" — rather than a
 * list of people, because the rule is what the server stores and what stays
 * true as children move between classes.
 *
 * It tells you how many people that rule reaches, live, before anything is
 * sent. Publishing to 300 families is not something to find out the size of
 * afterwards, and an audience that resolves to nobody is a mistake worth
 * catching at the keyboard rather than in a support call.
 *
 * Saving and publishing are deliberately two steps. A draft reaches nobody; it
 * is the publish that is irreversible, and it needs its own permission.
 */
const GROUPS = [
  { value: 'EVERYONE', label: 'Everyone at the school' },
  { value: 'PARENTS', label: 'All parents' },
  { value: 'TEACHERS', label: 'All teachers' },
  { value: 'CREW', label: 'All drivers and caretakers' },
  { value: 'STAFF', label: 'The school office' },
];

const KINDS = [
  { value: 'GENERAL', label: 'General notice' },
  { value: 'EVENT', label: 'Event or programme' },
  { value: 'HOLIDAY', label: 'Holiday' },
  { value: 'TRANSPORT', label: 'Transport' },
  { value: 'URGENT', label: 'Urgent' },
];

const PRIORITIES = [
  { value: 'LOW', label: 'Low' },
  { value: 'NORMAL', label: 'Normal' },
  { value: 'HIGH', label: 'Important' },
  { value: 'CRITICAL', label: 'Urgent' },
];

export function ComposeDrawer({ onClose, onSaved }) {
  const dispatch = useDispatch();
  const { can } = usePermission();

  const [form, setForm] = useState({
    title: '',
    body: '',
    kind: 'GENERAL',
    priority: 'NORMAL',
    requiresAcknowledgement: false,
    acknowledgeBy: '',
    eventOn: '',
  });

  const [groups, setGroups] = useState([]);
  const [classIds, setClassIds] = useState([]);
  const [busIds, setBusIds] = useState([]);

  const [options, setOptions] = useState({ classes: [], buses: [] });
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);

  const save = useMutation((body) => announcementsApi.create(body));
  const publish = useMutation((id) => announcementsApi.publish(id));

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const audience = useMemo(() => ({ groups, classIds, busIds }), [groups, classIds, busIds]);
  const addressed = groups.length > 0 || classIds.length > 0 || busIds.length > 0;

  /* The classes and buses the picker offers. */
  useEffect(() => {
    let live = true;

    Promise.all([
      classesApi.list({ limit: 100, sort: 'level' }).catch(() => ({ data: [] })),
      busesApi.list({ limit: 100, sort: 'fleetNumber' }).catch(() => ({ data: [] })),
    ]).then(([classRes, busRes]) => {
      if (!live) return;
      setOptions({ classes: classRes.data ?? [], buses: busRes.data ?? [] });
    });

    return () => {
      live = false;
    };
  }, []);

  /*
   * How many people this reaches, re-asked as the rule changes. Debounced:
   * ticking four classes should ask once, not four times, and each ask walks
   * the parent-child graph.
   */
  const refreshPreview = useCallback(async (rule) => {
    setPreviewing(true);
    try {
      setPreview(await announcementsApi.previewAudience(rule));
    } catch {
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  }, []);

  useEffect(() => {
    if (!addressed) {
      setPreview(null);
      return undefined;
    }

    const timer = setTimeout(() => refreshPreview(audience), 350);
    return () => clearTimeout(timer);
  }, [audience, addressed, refreshPreview]);

  const toggle = (list, setList, value) =>
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const payload = () => ({
    ...form,
    acknowledgeBy: form.acknowledgeBy || null,
    eventOn: form.eventOn || null,
    audience,
  });

  const valid = form.title.trim() && form.body.trim() && addressed;

  const submit = async ({ andPublish }) => {
    const created = await save.run(payload());

    if (!created.ok) {
      dispatch(
        addToast({ tone: 'error', title: 'Could not save', message: created.error.message }),
      );
      return;
    }

    if (!andPublish) {
      dispatch(addToast({ tone: 'success', title: 'Saved as a draft' }));
      onSaved?.();
      return;
    }

    const sent = await publish.run(created.data.publicId);

    dispatch(
      addToast(
        sent.ok
          ? {
              tone: 'success',
              title: 'Published',
              message: `Sent to ${sent.data.recipientCount} ${
                sent.data.recipientCount === 1 ? 'person' : 'people'
              }.`,
            }
          : {
              tone: 'error',
              title: 'Saved, but not sent',
              message: sent.error.message,
            },
      ),
    );

    onSaved?.();
  };

  const busy = save.loading || publish.loading;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Write an announcement"
      description="It reaches the people the audience describes, and nobody else."
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="secondary" disabled={!valid || busy} onClick={() => submit({ andPublish: false })}>
            Save as draft
          </Button>
          {can(P.ANNOUNCEMENT_PUBLISH) && (
            <Button icon={Send} loading={busy} disabled={!valid} onClick={() => submit({ andPublish: true })}>
              Publish now
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Title" htmlFor="ann-title" required>
          <Input
            id="ann-title"
            value={form.title}
            maxLength={160}
            placeholder="Independence Day"
            onChange={(e) => set({ title: e.target.value })}
          />
        </Field>

        <Field
          label="Message"
          htmlFor="ann-body"
          required
          hint="Plain words. Say what people have to do, and by when."
        >
          <Textarea
            id="ann-body"
            rows={6}
            maxLength={4000}
            value={form.body}
            placeholder="Children should come in white uniform and reach school by 07:00."
            onChange={(e) => set({ body: e.target.value })}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind" htmlFor="ann-kind">
            <Select
              id="ann-kind"
              value={form.kind}
              options={KINDS}
              onChange={(e) => set({ kind: e.target.value })}
            />
          </Field>

          <Field label="Priority" htmlFor="ann-priority">
            <Select
              id="ann-priority"
              value={form.priority}
              options={PRIORITIES}
              onChange={(e) => set({ priority: e.target.value })}
            />
          </Field>
        </div>

        <Field
          label="Date it is about"
          htmlFor="ann-event"
          hint="For an event or a holiday. Leave empty for a general notice."
        >
          <Input
            id="ann-event"
            type="date"
            value={form.eventOn}
            onChange={(e) => set({ eventOn: e.target.value })}
          />
        </Field>

        {/* Audience ------------------------------------------------------- */}

        <fieldset className="space-y-3 rounded border border-gray-200 p-3 dark:border-gray-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Who it goes to
          </legend>

          <div className="grid gap-2 sm:grid-cols-2">
            {GROUPS.map((group) => (
              <Checkbox
                key={group.value}
                label={group.label}
                checked={groups.includes(group.value)}
                onChange={() => toggle(groups, setGroups, group.value)}
              />
            ))}
          </div>

          {options.classes.length > 0 && (
            <Pickers
              title="Particular classes"
              hint="Reaches the guardians of the children in them, and the class teacher."
              options={options.classes.map((c) => ({ id: c._id, label: `Class ${c.name}` }))}
              selected={classIds}
              onToggle={(id) => toggle(classIds, setClassIds, id)}
            />
          )}

          {options.buses.length > 0 && (
            <Pickers
              title="Particular buses"
              hint="Reaches the guardians of the children riding them, and the crew."
              options={options.buses.map((b) => ({ id: b._id, label: b.fleetNumber }))}
              selected={busIds}
              onToggle={(id) => toggle(busIds, setBusIds, id)}
            />
          )}

          <AudienceSummary addressed={addressed} previewing={previewing} preview={preview} />
        </fieldset>

        {/* Acknowledgement ------------------------------------------------ */}

        <div className="space-y-3 rounded border border-gray-200 p-3 dark:border-gray-700">
          <Checkbox
            label="Ask everyone to confirm they have read it"
            hint="You will see who has, and who has not."
            checked={form.requiresAcknowledgement}
            onChange={(e) => set({ requiresAcknowledgement: e.target.checked })}
          />

          {form.requiresAcknowledgement && (
            <Field label="Confirm by" htmlFor="ann-ack-by">
              <Input
                id="ann-ack-by"
                type="date"
                value={form.acknowledgeBy}
                onChange={(e) => set({ acknowledgeBy: e.target.value })}
              />
            </Field>
          )}
        </div>

        <Alert tone="info">
          A published announcement cannot be edited — the confirmations under it are against
          that wording. A correction is a new announcement.
        </Alert>
      </div>
    </Drawer>
  );
}

/** How many people the rule reaches, and what that number is made of. */
function AudienceSummary({ addressed, previewing, preview }) {
  if (!addressed) {
    return (
      <p className="text-sm text-status-warn">
        Choose at least one group, class or bus. Nothing is addressed yet.
      </p>
    );
  }

  if (previewing && !preview) {
    return (
      <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
        <Spinner className="size-4" /> Working out who that is…
      </p>
    );
  }

  if (!preview) return null;

  return (
    <div
      className={clsx(
        'rounded px-3 py-2',
        preview.total === 0
          ? 'bg-status-warn-bg text-status-warn'
          : 'bg-brand-50 text-brand-800 dark:bg-brand-900/30 dark:text-brand-200',
      )}
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Users className="size-4" aria-hidden="true" />
        {preview.total === 0
          ? 'This reaches nobody'
          : `This reaches ${preview.total} ${preview.total === 1 ? 'person' : 'people'}`}
      </p>

      {preview.breakdown?.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {preview.breakdown.map((row) => (
            <li key={row.reason}>
              {row.count} × {row.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A compact multi-select for classes and buses — chips, not a long list. */
function Pickers({ title, hint, options, selected, onToggle }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{title}</p>
      <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>

      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {options.map((option) => {
          const on = selected.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(option.id)}
              className={clsx(
                'inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium transition-colors',
                on
                  ? 'bg-brand-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default ComposeDrawer;
