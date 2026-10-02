import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { CheckCircle2, LogIn, LogOut, RefreshCw, UserX, AlertTriangle } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { useOutbox } from './useOutbox.js';
import { useGeolocation } from '../../hooks/useGeolocation.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * The student manifest — the screen used most, and under the worst conditions.
 *
 * Designed for one hand on a moving bus:
 *   - one row per child, full width, 56px of tappable height
 *   - one primary action per row, which changes with the child's state
 *   - the action is taken locally and shown immediately; sending happens behind it
 *   - a filter row, because a caretaker looks for "who is still to board", not
 *     for a particular name
 *
 * Everything goes through the outbox. The caretaker is never told to try again.
 */
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'EXPECTED', label: 'To board' },
  { key: 'ONBOARD', label: 'On board' },
  { key: 'OFFBOARD', label: 'Dropped' },
  { key: 'ABSENT', label: 'Absent' },
];

export function CrewManifestPage() {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const [filter, setFilter] = useState('EXPECTED');

  /** Local overlay so a tap shows instantly, before the server has answered. */
  const [localStatus, setLocalStatus] = useState({});

  const position = useGeolocation();

  const fetchTrip = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    const active = trips.find((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED');
    if (!active) return null;
    return unwrap(await api.get(`/trips/${active._id}`));
  }, []);

  const { data: trip, loading, error, reload } = useRecord(fetchTrip, 'mine');

  const outboxState = useOutbox({
    onSynced: ({ sent }) => {
      if (sent > 0) {
        // Re-read so the server's view replaces the local overlay.
        reload();
        setLocalStatus({});
      }
    },
  });

  const manifest = useMemo(() => {
    if (!trip?.manifest) return [];
    return trip.manifest
      .map((row) => ({ ...row, status: localStatus[row.studentId] ?? row.status }))
      .sort((a, b) => a.studentName.localeCompare(b.studentName));
  }, [trip, localStatus]);

  const counts = useMemo(
    () =>
      manifest.reduce(
        (acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }),
        {},
      ),
    [manifest],
  );

  const visible = filter === 'all' ? manifest : manifest.filter((row) => row.status === filter);

  const act = async (row, action) => {
    const eventType = { board: 'ONBOARD', offboard: 'OFFBOARD', absent: 'ABSENT' }[action];

    // Optimistic: the child is already on the bus, so the screen should say so.
    setLocalStatus((s) => ({ ...s, [row.studentId]: eventType }));

    await outboxState.queue({
      tripId: trip._id,
      studentId: row.studentId,
      eventType,
      // Boarding and offboarding must record where they happened; absence need not.
      location:
        eventType === 'ABSENT'
          ? undefined
          : position.coords ?? { lat: trip.startLocation?.coordinates[1], lng: trip.startLocation?.coordinates[0] },
      locationAccuracy: position.accuracy,
      deviceId: localStorage.getItem('sb_device_id') ?? undefined,
    });

    dispatch(
      addToast({
        message: `${row.studentName} ${eventType === 'ONBOARD' ? 'marked on board' : eventType === 'OFFBOARD' ? 'dropped off' : 'marked absent'}.`,
        variant: 'success',
        timeoutMs: 2500,
      }),
    );
  };

  if (loading) return <LoadingState label="Loading your trip…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!trip) {
    return (
      <EmptyState
        title="No trip running"
        description="You have no active trip right now. Start one from the Trip tab."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Students" description={`${trip.busId?.fleetNumber} · ${trip.routeId?.name}`} />

      <SyncBanner {...outboxState} />

      {/* Counts double as filters: the question is usually "who is left". */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {FILTERS.map((f) => {
          const count = f.key === 'all' ? manifest.length : (counts[f.key] ?? 0);
          const active = filter === f.key;

          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={active}
              aria-label={`Show ${f.label.toLowerCase()} (${count})`}
              className={`shrink-0 rounded-full px-3.5 py-2 text-sm font-medium transition-colors ${
                active ? 'bg-brand-700 text-white' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 ring-1 ring-gray-200 dark:ring-gray-700'
              }`}
            >
              {f.label}
              <span className="ml-1.5 tabular-nums opacity-75">{count}</span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            icon={CheckCircle2}
            title={filter === 'EXPECTED' ? 'Everyone is accounted for' : 'Nobody in this list'}
            description={
              filter === 'EXPECTED'
                ? 'No students are still waiting to board.'
                : 'Try another filter.'
            }
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => (
            <ManifestRow
              key={row.studentId}
              row={row}
              canBoard={can(P.STUDENT_BOARD)}
              canOffboard={can(P.STUDENT_OFFBOARD)}
              canMarkAbsent={can(P.STUDENT_MARK_ABSENT)}
              onAction={act}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One child.
 *
 * The primary action depends on where they are in the journey, so the caretaker
 * never has to choose between buttons — there is one obvious thing to press.
 */
function ManifestRow({ row, canBoard, canOffboard, canMarkAbsent, onAction }) {
  const tone = {
    EXPECTED: 'idle',
    ONBOARD: 'ok',
    OFFBOARD: 'info',
    ABSENT: 'warn',
  }[row.status];

  const label = {
    EXPECTED: 'To board',
    ONBOARD: 'On board',
    OFFBOARD: 'Dropped off',
    ABSENT: 'Absent',
  }[row.status];

  return (
    <li>
      <Card className="p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold text-gray-900 dark:text-gray-100">{row.studentName}</p>
            <p className="truncate text-xs text-gray-500 dark:text-gray-400">{row.admissionNumber}</p>

            {/* e.g. "Must be handed to an adult" — the reason this field exists. */}
            {row.transportInstructions && (
              <p className="mt-1 flex items-start gap-1 text-xs font-medium text-status-warn">
                <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
                {row.transportInstructions}
              </p>
            )}
          </div>
          <Badge tone={tone} dot>
            {label}
          </Badge>
        </div>

        {/*
          Each action names the student in its accessible label. The visible
          text has to stay short for a thumb on a moving bus, but "On board" is
          also the name of a filter chip above — a screen reader would otherwise
          announce two identical buttons that do entirely different things.
        */}
        <div className="mt-3 flex gap-2">
          {row.status === 'EXPECTED' && canBoard && (
            <Button
              size="crew"
              icon={LogIn}
              aria-label={`Mark ${row.studentName} on board`}
              onClick={() => onAction(row, 'board')}
            >
              On board
            </Button>
          )}

          {row.status === 'EXPECTED' && canMarkAbsent && (
            <Button
              size="crew"
              variant="secondary"
              icon={UserX}
              className="max-w-36"
              aria-label={`Mark ${row.studentName} absent`}
              onClick={() => onAction(row, 'absent')}
            >
              Absent
            </Button>
          )}

          {row.status === 'ONBOARD' && canOffboard && (
            <Button
              size="crew"
              icon={LogOut}
              aria-label={`Drop off ${row.studentName}`}
              onClick={() => onAction(row, 'offboard')}
            >
              Drop off
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

/**
 * Sync status.
 *
 * Shown only when something needs saying. A caretaker working normally should
 * not see a banner telling them everything is fine — but they must be able to
 * tell at a glance that eleven taps are still waiting to reach the school.
 */
function SyncBanner({ pending, rejected, online, flushing, flush, discardRejected }) {
  if (rejected.length > 0) {
    return (
      <Alert
        variant="error"
        title={`${rejected.length} action${rejected.length === 1 ? '' : 's'} could not be saved`}
        action={
          <button type="button" onClick={discardRejected} className="text-xs underline">
            Dismiss
          </button>
        }
      >
        {rejected[0].rejectionReason} Tell the school office.
      </Alert>
    );
  }

  if (!online) {
    return (
      <Alert variant="warning" title="No signal">
        {pending > 0
          ? `${pending} action${pending === 1 ? '' : 's'} saved on this phone. They will be sent automatically.`
          : 'Keep working. Everything is saved on this phone and sent when signal returns.'}
      </Alert>
    );
  }

  if (pending > 0) {
    return (
      <Alert
        variant="info"
        title={`Sending ${pending} action${pending === 1 ? '' : 's'}`}
        action={
          <button
            type="button"
            onClick={flush}
            disabled={flushing}
            className="inline-flex items-center gap-1 text-xs underline disabled:opacity-50"
          >
            <RefreshCw className={`size-3 ${flushing ? 'animate-spin' : ''}`} aria-hidden="true" />
            Retry now
          </button>
        }
      >
        Saved on this phone.
      </Alert>
    );
  }

  return null;
}

export default CrewManifestPage;
