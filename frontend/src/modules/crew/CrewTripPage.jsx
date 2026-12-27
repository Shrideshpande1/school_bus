import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Play, Flag, Satellite, ClipboardList, TriangleAlert } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { incidents as incidentsApi, routes as routesApi } from '../../api/resources.js';
import { MapView } from '../../components/map/MapView.jsx';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { useGeolocation } from '../../hooks/useGeolocation.js';
import { useTrackingPublisher } from '../../hooks/useTrackingPublisher.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { InstallPrompt } from '../../components/layout/InstallPrompt.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from '../../components/ui/index.js';

/** A trip in any of these is on the road, and the bus should be reporting. */
const RUNNING_STATUSES = ['IN_TRANSIT', 'DELAYED', 'ROUTE_DEVIATION', 'BREAKDOWN', 'EMERGENCY'];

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
  const [reporting, setReporting] = useState(false);

  const fetchTrips = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    const active = trips.find((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED');
    if (!active) return { trip: null, all: trips };
    return { trip: unwrap(await api.get(`/trips/${active._id}`)), all: trips };
  }, []);

  const { data, loading, error, reload } = useRecord(fetchTrips, 'crew-trips');
  const trip = data?.trip;

  /*
   * The bus reports its position for as long as the trip is on the road, and
   * this is the only thing in the app that does so. It has to be called here,
   * above the loading and empty returns below, because a hook cannot sit behind
   * an early return — so the running check is made once here and reused where
   * the buttons are rendered.
   */
  const tripRunning = RUNNING_STATUSES.includes(trip?.status);

  const tracking = useTrackingPublisher({
    tripId: trip?._id,
    active: tripRunning,
    position,
  });

  /*
   * What the crew has already told the office about this run, so the screen
   * does not invite them to report the same breakdown three times while they
   * wait. Above the early returns for the same reason `tripRunning` is.
   */
  const fetchIncidents = useCallback(
    () => (trip?._id ? incidentsApi.forTrip(trip._id) : Promise.resolve([])),
    [trip?._id],
  );
  const { data: incidentData, reload: reloadIncidents } = useRecord(
    fetchIncidents,
    trip?._id ?? 'no-trip',
  );
  const openIncidents = incidentData ?? [];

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
        description="A trip reaches this screen once the office has created today’s run for your bus and named you on its crew. If you are expecting to drive, ask the office to check the trip’s crew — a trip with nobody named on it shows nothing here."
      />
    );
  }

  const checklistDone = Boolean(trip.checklistCompletedAt);
  const notStarted = trip.status === 'SCHEDULED' || trip.status === 'TRIP_READY';
  const running = tripRunning;

  return (
    <div className="space-y-4">
      <PageHeader title={trip.busId?.fleetNumber ?? 'Your bus'} description={trip.routeId?.name}>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <StatusBadge status={trip.status} />
          <Badge>{trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'}</Badge>
          <Badge>{format(new Date(trip.serviceDate), 'd MMM')}</Badge>
        </div>
      </PageHeader>

      {/*
        Above the GPS banner, because it is the fix for the failure that banner
        reports most often on an iPhone: the page was suspended, so there is no
        fix to publish and no publisher awake to publish it.
      */}
      <InstallPrompt />

      <GpsStatus position={position} tracking={tracking} />

      {/*
        `DR-07`. Shown only while the trip is on the road: before it starts the
        thing that matters is the vehicle check and the start button, and a map
        above them is 224 pixels of scrolling between the crew and the only
        action they can take.
      */}
      {tripRunning && can(P.ROUTE_VIEW) && <RouteMap trip={trip} position={position} />}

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
                <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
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

      {/*
        `DR-06`. Reporting a problem used to mean putting the trip into
        BREAKDOWN and nothing else — no record of what happened, and nothing
        for the office to send a replacement against. One tap, above End trip
        because a bus that has stopped is the more urgent of the two.
      */}
      {running && can(P.INCIDENT_CREATE) && (
        <Card>
          <CardBody className="space-y-3">
            <Button
              size="crew"
              variant="secondary"
              icon={TriangleAlert}
              onClick={() => setReporting(true)}
            >
              Report a problem
            </Button>

            {openIncidents.length > 0 && (
              <Alert variant="warning" title="The office has been told">
                {openIncidents[0].description}
              </Alert>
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

      {reporting && (
        <ReportIncidentDrawer
          trip={trip}
          position={position}
          onClose={() => setReporting(false)}
          onReported={() => {
            setReporting(false);
            reload();
            reloadIncidents();
          }}
        />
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
 * The route, and where the bus is on it (`DR-07`).
 *
 * The crew interface had no map at all — `MapView` was used by the fleet and
 * parent screens and by nothing the people actually driving could see. A driver
 * covering an unfamiliar route, or a relief driver covering someone else's, had
 * the stop names and the order and no picture of where any of them were.
 *
 * Two deliberate choices.
 *
 * **The marker is this phone's own fix, not the server's view of the bus.** It
 * is the same handset either way, but round-tripping through `/tracking/fleet`
 * would make the map go blank exactly when the crew most need it: in the dead
 * spot where the position is not reaching the school. `GpsStatus` above already
 * says when publishing is failing; the map should keep working regardless.
 *
 * **The route line is fetched here rather than read off the trip.** The trip
 * detail populates its route with the name and code only, and widening that
 * populate would put a polyline of several hundred points into every trip
 * response in the product, including the office's list screens. The crew hold
 * `route.view`, so one extra request from the one screen that wants it is the
 * cheaper trade. It is fetched once per trip, not per fix.
 *
 * It does carry a real cost: `MapView` lazy-loads about 155 kB of Leaflet into
 * the app least likely to have signal. That is paid once per deploy now that
 * the service worker keeps hashed assets (`PL-10`), which is the thing that
 * made this reasonable to add at all.
 */
function RouteMap({ trip, position }) {
  const routeId = trip.routeId?._id ?? trip.routeId;

  /*
   * Failure is silent on purpose. A route that will not load is a missing
   * picture, not a missing capability — every stop is still listed below with
   * its name, sequence and time, which is what the screen had before there was
   * a map. An error banner here would be one more thing to read on a moving
   * bus about something the crew cannot fix.
   */
  const fetchRoute = useCallback(
    () => (routeId ? routesApi.get(routeId).catch(() => null) : Promise.resolve(null)),
    [routeId],
  );

  const { data: route } = useRecord(fetchRoute, `crew-route-${routeId ?? 'none'}`);

  /** GeoJSON is [lng, lat]; everything above the API boundary is human order. */
  const path = useMemo(
    () => (route?.path?.coordinates ?? []).map(([lng, lat]) => ({ lat, lng })),
    [route],
  );

  const stops = useMemo(
    () =>
      (trip.stops ?? [])
        .filter((stop) => stop.location?.coordinates?.length === 2)
        .map((stop) => ({
          id: String(stop._id),
          name: stop.name,
          lng: stop.location.coordinates[0],
          lat: stop.location.coordinates[1],
          sequence: stop.sequence,
          radius: stop.geofenceRadiusMeters,
        })),
    [trip.stops],
  );

  /*
   * Centre on the bus where there is a fix, and on the first stop otherwise —
   * so the route is still drawn while the phone is still finding satellites,
   * rather than the card sitting empty for the first half minute of the trip.
   */
  const center = position.coords ?? (stops.length ? { lat: stops[0].lat, lng: stops[0].lng } : null);

  if (!center) return null;

  const here = position.coords
    ? [
        {
          id: String(trip.busId?._id ?? trip.busId),
          fleetNumber: trip.busId?.fleetNumber ?? 'This bus',
          lat: position.coords.lat,
          lng: position.coords.lng,
          heading: position.heading ?? null,
          health: position.isAccurate ? 'OK' : 'POOR_ACCURACY',
        },
      ]
    : [];

  return (
    <Card className="overflow-hidden">
      {/* Fixed and modest: enough to orient by, not enough to bury End trip. */}
      <div className="h-56">
        <MapView
          center={center}
          zoom={15}
          buses={here}
          stops={stops}
          path={path}
          followBusId={here[0]?.id}
        />
      </div>
    </Card>
  );
}

/**
 * GPS state.
 *
 * Shown only when there is a problem. A denied permission is the single most
 * common reason a bus goes dark on the school's map, and it is silent unless
 * something says so.
 */
function GpsStatus({ position, tracking }) {
  /*
   * A position the school never receives is the same as no position at all, so
   * a failing publisher is reported as loudly as a failing sensor. This is the
   * state that used to be invisible: the bus had a perfect fix and the map
   * still showed it parked.
   */
  if (tracking?.publishing && tracking.error) {
    return (
      <Alert variant="error" title="The school is not receiving this bus">
        {tracking.error} The bus has a GPS fix, but it is not reaching the school. Check the
        signal — this will keep retrying on its own.
      </Alert>
    );
  }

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
      <Satellite
        className={`size-3.5 ${tracking?.isReporting ? 'text-status-ok' : 'text-gray-400'}`}
        aria-hidden="true"
      />
      <span>
        {tracking?.isReporting
          ? `Live to school · accuracy ${Math.round(position.accuracy)} m`
          : `GPS good · accuracy ${Math.round(position.accuracy)} m`}
      </span>
    </div>
  );
}

/**
 * Report a problem, from the bus (`DR-06`, `WORKFLOWS.md §3` step 1–2).
 *
 * Built for one hand on a vehicle that has stopped, which is what
 * `CLAUDE.md` asks of every crew screen: six big targets for the kind, one
 * sentence, one tick, one button. No bus picker — it is the bus they are on.
 * No location field — it is read from the device. No status — it is always
 * open, and the office decides what happens next.
 *
 * "The bus cannot continue" is the tick that matters. It is what takes the
 * vehicle out of service and what turns the office's list entry red, so it
 * is phrased as a consequence the crew can judge rather than as a severity
 * they have to grade.
 */
function ReportIncidentDrawer({ trip, position, onClose, onReported }) {
  const dispatch = useDispatch();

  const [type, setType] = useState('VEHICLE_BREAKDOWN');
  const [description, setDescription] = useState('');
  const [stopped, setStopped] = useState(true);

  const report = useMutation(() =>
    incidentsApi.report({
      type,
      description: description.trim(),
      busId: trip.busId?._id ?? trip.busId,
      tripId: trip._id,
      vehicleOutOfService: stopped,
      ...(position?.coords ? { location: position.coords } : {}),
    }),
  );

  const submit = async () => {
    const result = await report.run();

    dispatch(
      addToast(
        result.ok
          ? { message: 'The office has been told.', variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );

    if (result.ok) onReported();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="Report a problem"
      description="The office is told straight away."
    >
      <div className="space-y-4">
        <Select
          label="What has happened"
          required
          value={type}
          onChange={(e) => setType(e.target.value)}
          options={[
            { value: 'VEHICLE_BREAKDOWN', label: 'The bus has broken down' },
            { value: 'ACCIDENT', label: 'An accident' },
            { value: 'DELAY', label: 'We are badly delayed' },
            { value: 'SECURITY', label: 'A security concern' },
            { value: 'STUDENT_SAFETY', label: 'A student safety concern' },
            { value: 'OTHER', label: 'Something else' },
          ]}
        />

        <Textarea
          label="What should the office know"
          required
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="The engine cut out and will not restart. We are on the hard shoulder."
        />

        <Checkbox
          label="The bus cannot continue"
          hint="Ticking this takes the vehicle out of service and asks the office for a replacement."
          checked={stopped}
          onChange={(e) => setStopped(e.target.checked)}
        />

        {/*
          An incident is not an emergency. A crew member who needs help now
          should be pressing the other button, and the screen says so rather
          than leaving them to work out which is which.
        */}
        <Alert variant="info">
          If anyone is in danger, use the emergency button instead — it alerts the school
          immediately and tells the parents of the children aboard.
        </Alert>

        <Button
          size="crew"
          icon={TriangleAlert}
          onClick={submit}
          loading={report.loading}
          disabled={description.trim().length < 3}
        >
          Tell the office
        </Button>
      </div>
    </Drawer>
  );
}

export default CrewTripPage;
