import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  UserX,
  AlertTriangle,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { useOutbox } from './useOutbox.js';
import { getDeviceId } from './device.js';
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

/**
 * Which stop a child belongs to on this run (`CA-05`).
 *
 * A manifest row carries both ends of the journey, frozen at build time, and
 * only one of them is the stop the bus is standing at: in the morning children
 * get on at their pickup stop, in the afternoon they get off at their drop. The
 * two are usually the same place and occasionally are not — a child collected
 * from home and dropped at a grandparent's — and the one time they differ is
 * the time getting it wrong hands a child to the wrong street.
 */
const stopIdFor = (row, tripType) =>
  String((tripType === 'MORNING' ? row.pickupStopId : row.dropStopId) ?? '');

/**
 * What is left to do for a child at the stop the bus is at.
 *
 * Morning: everyone still EXPECTED is still to be collected. Afternoon:
 * everyone ONBOARD is still to be handed over. ABSENT and already-handled rows
 * count as done either way, which is what makes "nobody left here" mean
 * something the crew can act on.
 */
const isOutstanding = (row, tripType) =>
  tripType === 'MORNING' ? row.status === 'EXPECTED' : row.status === 'ONBOARD';

export function CrewManifestPage() {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const [filter, setFilter] = useState('EXPECTED');

  /**
   * The stop the crew have confirmed the bus is at, or null for the whole run.
   *
   * This is the arrival confirmation (`CA-05`). Geofences already fire
   * server-side and tell the parents the bus is close, but a geofence cannot
   * record that a caretaker is standing at the door — GPS says where the bus
   * is, not that anyone has got off it. Confirming here does two things nothing
   * else did: it narrows forty names to the four that matter at this kerb, and
   * it stamps `stopId` on every event recorded while it is set, so the
   * attendance record says where each child actually boarded instead of falling
   * back to where the manifest said they would.
   */
  const [atStopId, setAtStopId] = useState(null);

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

  /*
   * Whether this crew member may work *this* trip's manifest, as answered by
   * the server (`canManageManifest` on the trip).
   *
   * Not derivable here. A driver on a driver-only van may; the same driver on
   * a bus with a caretaker may not; both hold the same permissions. Defaults
   * to true when the field is absent so that an older server — or a caretaker,
   * for whom the question has only ever had one answer — behaves exactly as
   * before.
   */
  const mayWork = trip?.canManageManifest !== false;

  const outboxState = useOutbox({
    // Scoped to this trip, so a failure from an earlier run — or from the
    // person who had the phone before — cannot appear over today's manifest.
    tripId: trip?._id,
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

  /**
   * The route's stops, each carrying the children who belong to it today.
   *
   * Built from the frozen manifest rather than from the assignments, for the
   * reason `TripStudent` gives: a child reassigned at lunchtime must not
   * rewrite this morning's list. Stops with nobody on them are kept — a stop
   * the bus still drives past is a stop the crew may need to confirm, and
   * hiding it would make the strip disagree with the road.
   */
  const stops = useMemo(() => {
    if (!trip?.stops?.length) return [];

    const byStop = new Map();
    for (const row of manifest) {
      const key = stopIdFor(row, trip.tripType);
      if (!byStop.has(key)) byStop.set(key, []);
      byStop.get(key).push(row);
    }

    return [...trip.stops]
      .sort((a, b) => a.sequence - b.sequence)
      .map((stop) => {
        const children = byStop.get(String(stop._id)) ?? [];
        return {
          ...stop,
          children,
          outstanding: children.filter((row) => isOutstanding(row, trip.tripType)).length,
        };
      });
  }, [trip, manifest]);

  const atStop = stops.find((s) => String(s._id) === atStopId) ?? null;

  /** The next stop with anything left to do, for the one-tap advance. */
  const nextStop = atStop
    ? stops.find((s) => s.sequence > atStop.sequence && s.outstanding > 0)
    : null;

  const visible = atStop
    ? atStop.children
    : filter === 'all'
      ? manifest
      : manifest.filter((row) => row.status === filter);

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
      /*
       * The stop the crew confirmed being at, when they have. Without it the
       * server falls back to the stop the manifest *expected* — which is right
       * most of the time and silently wrong exactly when it matters, because a
       * child picked up at the next stop along, or handed over early, is
       * recorded at a kerb the bus was not standing at.
       */
      ...(atStopId ? { stopId: atStopId } : {}),
      deviceId: getDeviceId(),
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
        description="You have no trip today, or it has finished. If the office says there is one, ask them to check that you are named on its crew."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Students" description={`${trip.busId?.fleetNumber} · ${trip.routeId?.name}`} />

      <SyncBanner {...outboxState} />

      {/*
        A driver looking at a manifest that is not theirs to work.

        The server decides this, not the permission set: a driver holds the
        attendance permissions so that one-person vehicles work at all, and on
        a bus with a caretaker aboard the same person must not be tapping names
        while driving. Said once, at the top, rather than leaving every row
        looking broken.
      */}
      {!mayWork && (
        <Alert variant="info" title="The caretaker records attendance on this bus">
          You can see who is expected and who is aboard. Marking children on and off is the
          caretaker’s job on this vehicle.
        </Alert>
      )}

      {/*
        The stop workflow (`CA-05`). Offered only where the route actually has
        stops, so a trip built without them falls back to the flat list rather
        than showing an empty strip and a dead end.
      */}
      {stops.length > 0 &&
        (atStop ? (
          <AtStopHeader
            stop={atStop}
            tripType={trip.tripType}
            nextStop={nextStop}
            onLeave={() => setAtStopId(null)}
            onNext={() => setAtStopId(String(nextStop._id))}
          />
        ) : (
          <StopPicker stops={stops} tripType={trip.tripType} onArrive={setAtStopId} />
        ))}

      {/*
        Counts double as filters: the question is usually "who is left".
        Hidden at a stop, where the list is already four names long and a second
        way to narrow it is one more thing to read on a moving bus.
      */}
      <div className={`-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 ${atStop ? 'hidden' : ''}`}>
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
            title={
              atStop
                ? 'Nobody is listed for this stop'
                : filter === 'EXPECTED'
                  ? 'Everyone is accounted for'
                  : 'Nobody in this list'
            }
            description={
              atStop
                ? 'No child on today’s manifest gets on or off here. Carry on to the next stop.'
                : filter === 'EXPECTED'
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
              canBoard={mayWork && can(P.STUDENT_BOARD)}
              canOffboard={mayWork && can(P.STUDENT_OFFBOARD)}
              canMarkAbsent={mayWork && can(P.STUDENT_MARK_ABSENT)}
              onAction={act}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "Which stop are you at?" (`CA-05`)
 *
 * The screen the manifest never had. Without it a caretaker at the third kerb
 * of the morning is looking at forty alphabetical names and has to know which
 * four belong to this pavement — by name, for children they may have met twice.
 * The route already knows. This asks one question with one tap per answer.
 *
 * Ordered by the route's own sequence, not by how much is left, because the
 * list has to match the order the bus meets them in; a strip that reorders
 * itself as the morning goes on is one nobody can scan ahead in.
 *
 * Every row stays tappable, including the ones with nothing left to do. A crew
 * member who needs to correct a child they marked at the wrong stop has to be
 * able to go back to it, and a disabled row would make that impossible without
 * leaving the stop view entirely.
 */
function StopPicker({ stops, tripType, onArrive }) {
  const verb = tripType === 'MORNING' ? 'to board' : 'to drop off';

  return (
    <Card>
      <div className="border-b border-gray-100 px-4 py-3 dark:border-gray-700">
        <p className="text-base font-semibold text-gray-900 dark:text-gray-100">
          Which stop are you at?
        </p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Tap one when you pull in, and this list narrows to the children for it.
        </p>
      </div>

      <ol className="divide-y divide-gray-100 dark:divide-gray-700">
        {stops.map((stop) => (
          <li key={stop._id}>
            <button
              type="button"
              onClick={() => onArrive(String(stop._id))}
              /* 64px, matching the crew button height: thumb-sized without looking. */
              className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-gray-100 dark:active:bg-gray-700"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-sm font-semibold tabular-nums text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                {stop.sequence}
              </span>

              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium text-gray-900 dark:text-gray-100">
                  {stop.name}
                </span>
                <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                  {stop.outstanding > 0
                    ? `${stop.outstanding} ${verb}`
                    : stop.children.length > 0
                      ? 'All done here'
                      : 'Nobody today'}
                </span>
              </span>

              {stop.outstanding > 0 ? (
                <Badge tone="warn">{stop.outstanding}</Badge>
              ) : (
                stop.children.length > 0 && (
                  <CheckCircle2 className="size-5 shrink-0 text-status-ok" aria-hidden="true" />
                )
              )}
            </button>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/**
 * The bus is at this stop.
 *
 * One line saying where, one way back, and — once the kerb is clear — one
 * button to the next stop that still needs something. That last one is the
 * whole interaction budget `CLAUDE.md` allows on a moving vehicle: the crew
 * should not have to reopen a picker and find their place in it between every
 * pair of stops.
 *
 * The advance is offered only when nothing is outstanding here. Showing it
 * early would put "next stop" under the thumb of somebody who still has a child
 * on the pavement.
 */
function AtStopHeader({ stop, tripType, nextStop, onLeave, onNext }) {
  const done = stop.outstanding === 0;

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <MapPin className="mt-0.5 size-5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />

        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-gray-900 dark:text-gray-100">
            Stop {stop.sequence} · {stop.name}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {done
              ? 'Everyone here is accounted for.'
              : `${stop.outstanding} still ${tripType === 'MORNING' ? 'to board' : 'to drop off'}.`}
          </p>
        </div>

        <button
          type="button"
          onClick={onLeave}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-gray-600 underline dark:text-gray-300"
        >
          <ArrowLeft className="size-3" aria-hidden="true" />
          All stops
        </button>
      </div>

      {done && nextStop && (
        <Button size="crew" variant="secondary" icon={ArrowRight} className="mt-3" onClick={onNext}>
          Next stop · {nextStop.name}
        </Button>
      )}
    </Card>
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
