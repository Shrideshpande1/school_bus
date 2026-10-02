import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Play, Flag, Satellite, ClipboardList } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { useGeolocation } from '../../hooks/useGeolocation.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui/index.js';

/**
 * The crew's home screen: today's trip, and the one action that matters next.
 *
 * Start and end are the two heaviest-consequence buttons in the product, so
 * they are the only full-width ones, and ending a trip with a child
 * unaccounted for is deliberately a dead end here — the server refuses it and
 * this screen says who to call rather than offering an override the crew
 * cannot authorise.
 */
export function CrewTripPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { can } = usePermission();
  const position = useGeolocation();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [blocked, setBlocked] = useState(null);

  const fetchTrips = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    const active = trips.find((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED');
    if (!active) return { trip: null, all: trips };
    return { trip: unwrap(await api.get(`/trips/${active._id}`)), all: trips };
  }, []);

  const { data, loading, error, reload } = useRecord(fetchTrips, 'crew-trips');
  const trip = data?.trip;

  const start = useMutation((tripId) =>
    api.post(`/trips/${tripId}/start`, position.coords ? { location: position.coords } : {}),
  );

  const complete = useMutation((tripId) =>
    api.post(`/trips/${tripId}/complete`, position.coords ? { location: position.coords } : {}),
  );

  const onStart = async () => {
    const result = await start.run(trip._id);
    if (result.ok) {
      dispatch(addToast({ message: 'Trip started. Safe journey.', variant: 'success' }));
      reload();
    } else {
      dispatch(addToast({ message: result.error.message, variant: 'error' }));
    }
  };

  const onComplete = async () => {
    setConfirmEnd(false);
    const result = await complete.run(trip._id);

    if (result.ok) {
      dispatch(addToast({ message: 'Trip completed. Everyone is accounted for.', variant: 'success' }));
      reload();
      return;
    }

    /*
     * The reconciliation block. Not an error to dismiss — it means a child may
     * still be on the bus, so the screen names them and stops.
     */
    if (result.error.code === 'RECONCILIATION_INCOMPLETE') {
      setBlocked(result.error.details);
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  if (loading) return <LoadingState label="Loading your trip…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!trip) {
    return (
      <EmptyState
        title="No trip assigned"
        description="There is no trip for you today, or they have all finished. Check with the school office if that looks wrong."
      />
    );
  }

  const checklistDone = Boolean(trip.checklistCompletedAt);
  const notStarted = trip.status === 'SCHEDULED' || trip.status === 'TRIP_READY';
  const running = ['IN_TRANSIT', 'DELAYED', 'ROUTE_DEVIATION', 'BREAKDOWN', 'EMERGENCY'].includes(trip.status);

  return (
    <div className="space-y-4">
      <PageHeader title={trip.busId?.fleetNumber ?? 'Your bus'} description={trip.routeId?.name}>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <StatusBadge status={trip.status} />
          <Badge>{trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'}</Badge>
          <Badge>{format(new Date(trip.serviceDate), 'd MMM')}</Badge>
        </div>
      </PageHeader>

      <GpsStatus position={position} />

      {blocked && (
        <Alert variant="error" title="Students still on board">
          <p>
            {blocked.stillOnboard.map((s) => s.name).join(', ')}{' '}
            {blocked.stillOnboard.length === 1 ? 'is' : 'are'} still marked as on board. Drop them
            off, or call the school office — only an administrator can end a trip with a student
            unaccounted for.
          </p>
        </Alert>
      )}

      {/* Counts first: the caretaker's running tally of who is where. */}
      <Card>
        <CardHeader title="Students" />
        <CardBody>
          <dl className="grid grid-cols-4 gap-2 text-center">
            {[
              ['Expected', trip.counts.expected, 'text-gray-900 dark:text-gray-100'],
              ['On board', trip.counts.boarded, 'text-status-ok'],
              ['Dropped', trip.counts.offboarded, 'text-brand-700'],
              ['Absent', trip.counts.absent, 'text-status-warn'],
            ].map(([label, value, tone]) => (
              <div key={label}>
                <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</dt>
                <dd className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</dd>
              </div>
            ))}
          </dl>

          <Button
            variant="secondary"
            size="crew"
            className="mt-4"
            onClick={() => navigate('/crew/manifest')}
          >
            Open student list
          </Button>
        </CardBody>
      </Card>

      {/* The next action, and only that. */}
      {notStarted && (
        <Card>
          <CardBody className="space-y-3">
            {!checklistDone ? (
              /*
               * The vehicle check is a driver task (docs/RBAC.md) — brakes,
               * tyres, lights. A caretaker is told what is holding the trip up
               * but is not offered a button that would land them on a 403.
               */
              can(P.CHECKLIST_SUBMIT) ? (
                <>
                  <Alert variant="warning" title="Vehicle check needed">
                    Complete the vehicle checklist before you set off.
                  </Alert>
                  <Button size="crew" icon={ClipboardList} onClick={() => navigate('/crew/checklist')}>
                    Do the vehicle check
                  </Button>
                </>
              ) : (
                <Alert variant="warning" title="Waiting for the vehicle check">
                  The driver needs to complete the vehicle checklist before this trip can start.
                </Alert>
              )
            ) : (
              can(P.TRIP_START) && (
                <Button size="crew" icon={Play} loading={start.loading} onClick={onStart}>
                  Start trip
                </Button>
              )
            )}
          </CardBody>
        </Card>
      )}

      {running && can(P.TRIP_END) && (
        <Card>
          <CardBody>
            <Button
              size="crew"
              variant="danger"
              icon={Flag}
              loading={complete.loading}
              onClick={() => setConfirmEnd(true)}
            >
              End trip
            </Button>
          </CardBody>
        </Card>
      )}

      {trip.stops?.length > 0 && (
        <Card>
          <CardHeader title="Stops" />
          <CardBody className="p-0">
            <ol className="divide-y divide-gray-100 dark:divide-gray-700">
              {trip.stops.map((stop) => (
                <li key={stop._id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-xs font-semibold tabular-nums text-gray-600 dark:text-gray-300">
                    {stop.sequence}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-gray-900 dark:text-gray-100">{stop.name}</p>
                    {stop.landmark && <p className="truncate text-xs text-gray-500 dark:text-gray-400">{stop.landmark}</p>}
                  </div>
                  {(trip.tripType === 'MORNING' ? stop.morningArrivalTime : stop.afternoonArrivalTime) && (
                    <span className="shrink-0 text-sm tabular-nums text-gray-500 dark:text-gray-400">
                      {trip.tripType === 'MORNING' ? stop.morningArrivalTime : stop.afternoonArrivalTime}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        onConfirm={onComplete}
        loading={complete.loading}
        title="End this trip?"
        message={
          trip.counts.boarded > 0
            ? `${trip.counts.boarded} student${trip.counts.boarded === 1 ? ' is' : 's are'} still marked on board. Ending now will be refused until they are dropped off.`
            : 'Everyone is accounted for. The trip will be closed and the bus marked available.'
        }
        confirmLabel="End trip"
        variant={trip.counts.boarded > 0 ? 'danger' : 'primary'}
      />
    </div>
  );
}

/**
 * GPS state.
 *
 * Shown only when there is a problem. A denied permission is the single most
 * common reason a bus goes dark on the school's map, and it is silent unless
 * something says so.
 */
function GpsStatus({ position }) {
  if (position.permission === 'denied') {
    return (
      <Alert variant="error" title="Location is switched off">
        The school cannot see where this bus is. Turn on location for this app in your phone
        settings.
      </Alert>
    );
  }

  if (!position.hasFix) {
    return (
      <Alert variant="warning" title="Waiting for GPS">
        Looking for a signal. Attendance still works without it.
      </Alert>
    );
  }

  if (!position.isAccurate) {
    return (
      <Alert variant="warning" title="Weak GPS signal">
        Accuracy is about {Math.round(position.accuracy)} m. The map may lag behind.
      </Alert>
    );
  }

  return (
    <div className="flex items-center gap-2 px-1 text-xs text-gray-500 dark:text-gray-400">
      <Satellite className="size-3.5 text-status-ok" aria-hidden="true" />
      <span>GPS good · accuracy {Math.round(position.accuracy)} m</span>
    </div>
  );
}

export default CrewTripPage;
