import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { Check, X, ClipboardCheck } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Button,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * Pre-trip vehicle inspection.
 *
 * Nine items, each a plain yes/no with targets big enough to hit without
 * looking. There is deliberately no "mark all as fine" button: a checklist that
 * can be cleared in one tap is a checklist nobody performs, and this one is the
 * last point at which a missing fire extinguisher gets noticed.
 *
 * A failed item needs a note, which the server also enforces. It does not block
 * the trip — whether to run a bus with a faulty light is the school's call, not
 * software's — but it is recorded and the trip is not marked ready.
 */
const ITEMS = [
  { key: 'BRAKES', label: 'Brakes', hint: 'Firm, no pulling to one side' },
  { key: 'LIGHTS', label: 'Lights & indicators', hint: 'Head, tail, brake, indicators' },
  { key: 'TYRES', label: 'Tyres', hint: 'Pressure and visible wear' },
  { key: 'DOORS', label: 'Doors', hint: 'Open, close and latch properly' },
  { key: 'FIRST_AID_KIT', label: 'First aid kit', hint: 'Present and stocked' },
  { key: 'FIRE_EXTINGUISHER', label: 'Fire extinguisher', hint: 'Present and in date' },
  { key: 'EMERGENCY_EXIT', label: 'Emergency exit', hint: 'Clear and operable' },
  { key: 'GPS_DEVICE', label: 'GPS / phone', hint: 'Charged and reporting' },
  { key: 'DOCUMENTS', label: 'Vehicle documents', hint: 'In the vehicle and valid' },
];

export function CrewChecklistPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();

  /** `{ [key]: { ok: boolean, note?: string } }` — unanswered keys are absent. */
  const [answers, setAnswers] = useState({});

  const fetchTrip = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    const pending = trips.find((t) => t.status === 'SCHEDULED' || t.status === 'TRIP_READY');
    return pending ?? null;
  }, []);

  const { data: trip, loading, error, reload } = useRecord(fetchTrip, 'crew-checklist');

  const submit = useMutation((payload) => api.post(`/trips/${trip._id}/checklist`, payload));

  const answered = Object.keys(answers).length;
  const failed = Object.entries(answers).filter(([, v]) => !v.ok);
  const missingNotes = failed.filter(([, v]) => !v.note?.trim());
  const complete = answered === ITEMS.length && missingNotes.length === 0;

  const setAnswer = (key, ok) =>
    setAnswers((prev) => ({ ...prev, [key]: { ...prev[key], ok } }));

  const setNote = (key, note) =>
    setAnswers((prev) => ({ ...prev, [key]: { ...prev[key], note } }));

  const onSubmit = async () => {
    const result = await submit.run({
      items: ITEMS.map(({ key }) => ({
        item: key,
        ok: answers[key].ok,
        note: answers[key].note?.trim() || undefined,
      })),
    });

    if (!result.ok) {
      dispatch(addToast({ message: result.error.message, variant: 'error' }));
      return;
    }

    const failures = result.data?.data?.failedItems ?? [];
    dispatch(
      addToast({
        message: failures.length
          ? `Checklist recorded with ${failures.length} issue${failures.length === 1 ? '' : 's'}. The school has been notified.`
          : 'Vehicle check passed. You can start the trip.',
        variant: failures.length ? 'warning' : 'success',
      }),
    );
    navigate('/crew');
  };

  if (loading) return <LoadingState label="Loading…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!trip) {
    return (
      <EmptyState
        icon={ClipboardCheck}
        title="No check needed"
        description="There is no trip waiting to start. The vehicle check is done before each trip."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vehicle check"
        description={`${trip.busId?.fleetNumber ?? 'Your bus'} · before you set off`}
      />

      <div
        className="flex items-center justify-between rounded-lg bg-white dark:bg-gray-800 px-4 py-3 text-sm ring-1 ring-gray-200 dark:ring-gray-700"
        aria-live="polite"
      >
        <span className="text-gray-600 dark:text-gray-300">Checked</span>
        <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
          {answered} of {ITEMS.length}
        </span>
      </div>

      {failed.length > 0 && (
        <Alert variant="warning" title={`${failed.length} issue${failed.length === 1 ? '' : 's'} found`}>
          Add a note for each one. The school will see them.
        </Alert>
      )}

      <ul className="space-y-2">
        {ITEMS.map((item) => {
          const answer = answers[item.key];

          return (
            <li key={item.key}>
              <Card className="p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-gray-900 dark:text-gray-100">{item.label}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{item.hint}</p>
                  </div>

                  <div className="flex shrink-0 gap-2">
                    {/* Two targets, each comfortably tappable without looking. */}
                    <button
                      type="button"
                      aria-pressed={answer?.ok === true}
                      aria-label={`${item.label}: fine`}
                      onClick={() => setAnswer(item.key, true)}
                      className={`flex size-12 items-center justify-center rounded-lg ring-1 transition-colors ${
                        answer?.ok === true
                          ? 'bg-status-ok text-white ring-status-ok'
                          : 'bg-white dark:bg-gray-800 text-gray-400 dark:text-gray-500 ring-gray-300 dark:ring-gray-600'
                      }`}
                    >
                      <Check className="size-5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      aria-pressed={answer?.ok === false}
                      aria-label={`${item.label}: problem`}
                      onClick={() => setAnswer(item.key, false)}
                      className={`flex size-12 items-center justify-center rounded-lg ring-1 transition-colors ${
                        answer?.ok === false
                          ? 'bg-status-danger text-white ring-status-danger'
                          : 'bg-white dark:bg-gray-800 text-gray-400 dark:text-gray-500 ring-gray-300 dark:ring-gray-600'
                      }`}
                    >
                      <X className="size-5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {answer?.ok === false && (
                  <Input
                    label="What is wrong?"
                    required
                    className="mt-3"
                    value={answer.note ?? ''}
                    onChange={(e) => setNote(item.key, e.target.value)}
                    error={!answer.note?.trim() ? 'A note is required.' : undefined}
                  />
                )}
              </Card>
            </li>
          );
        })}
      </ul>

      <Button size="crew" loading={submit.loading} disabled={!complete} onClick={onSubmit}>
        {answered < ITEMS.length
          ? `${ITEMS.length - answered} left to check`
          : missingNotes.length > 0
            ? 'Add the missing notes'
            : 'Submit vehicle check'}
      </Button>
    </div>
  );
}

export default CrewChecklistPage;
