import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';
import {
  AlertTriangle,
  Check,
  Clock,
  MapPin,
  MessageSquare,
  Send,
  TrafficCone,
  UserX,
  Wrench,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { crewMessages as crewMessagesApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Tell people something about this run (`CA-08`, `CA-10`, `CA-11`).
 *
 * Designed around taps rather than typing. `CLAUDE.md` requires the crew
 * interface to minimise interaction while the vehicle is moving, and a
 * caretaker composing a sentence one thumb at a time on a bus is the thing
 * this screen exists to replace. A kind, how late, who should hear it — three
 * taps and send. The school's own wording is built on the server, so no
 * family ever receives half a sentence.
 *
 * There is no recipient field anywhere on this screen, and that is the
 * feature: the audience is the manifest, and a crew member cannot reach a
 * parent outside it.
 */
const KINDS = [
  { value: 'RUNNING_LATE', label: 'Running late', icon: Clock, needsDelay: true },
  { value: 'TRAFFIC', label: 'Stuck in traffic', icon: TrafficCone, needsDelay: true },
  { value: 'BREAKDOWN', label: 'Broken down', icon: Wrench },
  { value: 'DIVERTED', label: 'Diverted', icon: MapPin },
  { value: 'ARRIVING_SOON', label: 'Arriving soon', icon: Check },
  { value: 'CHILD_NOT_AT_STOP', label: 'Child not at stop', icon: UserX, needsChild: true },
  { value: 'OTHER', label: 'Something else', icon: MessageSquare, needsNote: true },
];

const AUDIENCES = [
  { value: 'TRIP_PARENTS', label: "This run's parents" },
  { value: 'OFFICE', label: 'The office' },
  { value: 'CLASS_TEACHERS', label: 'Class teachers' },
];

const DELAYS = [5, 10, 15, 20, 30, 45];

export function CrewMessagePage() {
  const dispatch = useDispatch();

  const [kind, setKind] = useState('RUNNING_LATE');
  const [delayMinutes, setDelayMinutes] = useState(15);
  const [audiences, setAudiences] = useState(['TRIP_PARENTS']);
  const [studentId, setStudentId] = useState('');
  const [note, setNote] = useState('');

  const fetchTrip = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    const active = trips.find((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED');
    if (!active) return { trip: null, manifest: [], sent: [] };

    const [trip, sent] = await Promise.all([
      api.get(`/trips/${active._id}`).then(unwrap),
      crewMessagesApi.forTrip(active._id).catch(() => []),
    ]);

    // `getTrip` returns the frozen manifest as `manifest`, not `students`.
    return { trip, manifest: trip.manifest ?? [], sent };
  }, []);

  const { data, loading, error, reload } = useRecord(fetchTrip, 'crew-message');

  const send = useMutation((body) => crewMessagesApi.send(data.trip._id, body));

  const selected = useMemo(() => KINDS.find((k) => k.value === kind) ?? KINDS[0], [kind]);

  if (loading && !data) return <LoadingState label="Loading your trip…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!data?.trip) {
    return (
      <EmptyState
        icon={MessageSquare}
        title="No trip running"
        description="Messages are about a run. Start your trip and this screen becomes available."
      />
    );
  }

  const manifest = data.manifest ?? [];
  const sent = data.sent ?? [];

  const toggle = (value) =>
    setAudiences((current) =>
      current.includes(value) ? current.filter((a) => a !== value) : [...current, value],
    );

  const blocked =
    audiences.length === 0 ||
    (selected.needsChild && !studentId) ||
    (selected.needsNote && !note.trim());

  const submit = async () => {
    const result = await send.run({
      kind,
      audiences,
      note: note.trim() || undefined,
      delayMinutes: selected.needsDelay ? delayMinutes : undefined,
      studentId: selected.needsChild ? studentId : undefined,
    });

    if (result.ok) {
      dispatch(
        addToast({
          message: `Sent to ${result.data.reached} ${result.data.reached === 1 ? 'person' : 'people'}.`,
          variant: 'success',
        }),
      );
      setNote('');
      setStudentId('');
      reload();
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  return (
    <div className="space-y-5">
      <Alert variant="info">
        Nobody sees your number and you never see theirs. Replies come back to the school office
        as a query.
      </Alert>

      {/* What. Big targets: this is used on a moving bus. */}
      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-200">
          What is happening?
        </h2>

        <div className="grid grid-cols-2 gap-2">
          {KINDS.map((option) => {
            const Icon = option.icon;
            const active = kind === option.value;

            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setKind(option.value)}
                aria-pressed={active}
                className={clsx(
                  'flex min-h-14 items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm font-medium transition-colors',
                  active
                    ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-900/40 dark:text-brand-100'
                    : 'border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
                )}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                {option.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* How late. Preset buttons rather than a number field. */}
      {selected.needsDelay && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-200">
            How late?
          </h2>

          <div className="flex flex-wrap gap-2">
            {DELAYS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                onClick={() => setDelayMinutes(minutes)}
                aria-pressed={delayMinutes === minutes}
                className={clsx(
                  'min-h-12 min-w-16 rounded-lg border px-3 text-sm font-semibold transition-colors',
                  delayMinutes === minutes
                    ? 'border-brand-500 bg-brand-500 text-white'
                    : 'border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
                )}
              >
                {minutes}m
              </button>
            ))}
          </div>
        </section>
      )}

      {selected.needsChild && (
        <Select
          label="Which child"
          required
          placeholder="Choose"
          options={manifest.map((row) => ({
            value: String(row.studentId?._id ?? row.studentId),
            label: row.studentName ?? 'Student',
          }))}
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          hint="Only this child's parents are told, not the whole run."
        />
      )}

      {/* Who. */}
      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-200">
          Who should hear it?
        </h2>

        <div className="flex flex-wrap gap-2">
          {AUDIENCES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => toggle(option.value)}
              aria-pressed={audiences.includes(option.value)}
              className={clsx(
                'min-h-12 rounded-lg border px-4 text-sm font-medium transition-colors',
                audiences.includes(option.value)
                  ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-900/40 dark:text-brand-100'
                  : 'border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>

      <Textarea
        label="Anything to add"
        rows={2}
        required={selected.needsNote}
        placeholder="Held at the level crossing."
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <Button size="crew" icon={Send} onClick={submit} loading={send.loading} disabled={blocked}>
        {audiences.length === 0 ? 'Choose who to tell' : 'Send'}
      </Button>

      {/* What has already gone out, so nobody sends the same thing twice. */}
      {sent.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-200">
            Already sent
          </h2>

          <ul className="space-y-2">
            {sent.map((message) => (
              <li key={message.publicId}>
                <Card>
                  <CardBody className="py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {message.title}
                      </p>
                      <Badge tone="idle">
                        {message.sentAt ? format(new Date(message.sentAt), 'HH:mm') : ''}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">
                      {message.body}
                    </p>
                  </CardBody>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      {send.error && (
        <Alert variant="error" correlationId={send.error.correlationId}>
          {send.error.message}
        </Alert>
      )}

      {manifest.length === 0 && (
        <Alert variant="warning" title="No children on this run yet">
          <AlertTriangle className="hidden" aria-hidden="true" />
          A message to this run&apos;s parents will reach nobody until the manifest is built.
        </Alert>
      )}
    </div>
  );
}

export default CrewMessagePage;
