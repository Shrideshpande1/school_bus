import { useCallback, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  MapPin,
  Plus,
  RefreshCw,
  Users,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { CreateTripsDrawer } from './CreateTripsDrawer.jsx';
import { DayReadiness } from './DayReadiness.jsx';
import { TripMessages } from './TripMessages.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  EmptyState,
  ErrorState,
  LoadingState,
  Input,
  ListCard,
  ListToolbar,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
} from '../../components/ui/index.js';

/**
 * Trips.
 *
 * A list of days' runs, and a detail view that is really an audit trail: who
 * was expected, who boarded, when the bus reached each stop, and how the trip
 * ended. This is the screen a school opens when a parent rings to ask what
 * happened on Tuesday, so it is built to answer that rather than to look busy.
 */
export function TripsPage() {
  const [serviceDate, setServiceDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [status, setStatus] = useState('');
  const [selectedTripId, setSelectedTripId] = useState(null);
  const [creating, setCreating] = useState(false);
  const { can } = usePermission();

  const fetchTrips = useCallback(
    () =>
      api
        .get('/trips', { params: { serviceDate, ...(status ? { status } : {}) } })
        .then(unwrap),
    [serviceDate, status],
  );

  const { data: trips, loading, error, reload } = useRecord(fetchTrips, `${serviceDate}:${status}`);

  if (selectedTripId) {
    return <TripDetail tripId={selectedTripId} onBack={() => setSelectedTripId(null)} />;
  }

  return (
    <div className="space-y-4">
      {/*
        The day's setup, above the day's runs.

        Deliberately first and always open. The failure it exists to catch is
        silent everywhere else — a trip with no crew looks like an ordinary row
        in the list below — so it cannot be something an office has to know to
        go and look for.
      */}
      <DayReadiness serviceDate={serviceDate} onChanged={reload} />

      {/*
        Not a `DataTable` — a trip row is a summary with its own controls, not a
        grid of fields — but the same box, so it reads as the other lists do.
      */}
      <ListCard>
        <ListToolbar
          filters={[
            {
              key: 'serviceDate',
              label: 'Service date',
              type: 'date',
              value: serviceDate,
              defaultValue: serviceDate,
              onChange: setServiceDate,
            },
            {
              key: 'status',
              label: 'Status',
              value: status,
              onChange: setStatus,
              options: [
                { value: '', label: 'Any status' },
                { value: 'SCHEDULED', label: 'Scheduled' },
                { value: 'IN_TRANSIT', label: 'On route' },
                { value: 'COMPLETED', label: 'Completed' },
                { value: 'EMERGENCY', label: 'Emergency' },
                { value: 'BREAKDOWN', label: 'Breakdown' },
              ],
            },
          ]}
          actions={
            can(P.TRIP_CREATE) && (
              <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>
                Create trips
              </Button>
            )
          }
          onRefresh={reload}
          refreshing={loading}
        />

        {loading && <LoadingState label="Loading trips…" />}
        {error && <ErrorState error={error} onRetry={reload} />}

        {!loading && !error && (trips?.length ?? 0) === 0 && (
          <EmptyState
            title="No trips on this date"
            description="Trips are created for each bus and run, usually one in the morning and one in the afternoon."
            action={
              can(P.TRIP_CREATE) && (
                <Button icon={Plus} onClick={() => setCreating(true)}>
                  Create trips
                </Button>
              )
            }
          />
        )}

      {creating && (
        <CreateTripsDrawer
          serviceDate={serviceDate}
          onClose={() => setCreating(false)}
          onCreated={(date) => {
            // Jump to the date the trips were made for, so they are visible
            // immediately rather than behind a filter the user forgot to move.
            setServiceDate(date);
            reload();
          }}
        />
      )}

        {!loading && !error && trips?.length > 0 && (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {trips.map((trip) => (
                <li key={trip._id}>
                  <button
                    type="button"
                    onClick={() => setSelectedTripId(trip._id)}
                    className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:bg-gray-800"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-gray-900 dark:text-gray-100">
                        {trip.busId?.fleetNumber ?? 'Bus'}
                        <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
                          {trip.routeId?.name}
                        </span>
                      </p>
                      <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                        {trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'} · {trip.publicId}
                        {trip.driverId && ` · ${trip.driverId.firstName} ${trip.driverId.lastName ?? ''}`}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {/*
                        Called out, not buried. A trip that ended with a child
                        unaccounted for is the reason this list exists.
                      */}
                      {trip.reconciliation?.completedCleanly === false && (
                        <Badge tone="danger" dot>
                          Override
                        </Badge>
                      )}

                      {/*
                        A trip nobody is on. It reads as a normal scheduled run
                        everywhere else, and it is the one row in this list that
                        cannot possibly happen — so it is marked here too, not
                        only in the panel above.
                      */}
                      {trip.status === 'SCHEDULED' && !trip.driverId && (
                        <Badge tone="danger" dot>
                          No crew
                        </Badge>
                      )}
                      <StatusBadge status={trip.status} />
                    </div>
                  </button>
                </li>
            ))}
          </ul>
        )}
      </ListCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Detail                                                                     */
/* -------------------------------------------------------------------------- */

function TripDetail({ tripId, onBack }) {
  const fetchTrip = useCallback(() => api.get(`/trips/${tripId}`).then(unwrap), [tripId]);
  const { data: trip, loading, error, reload } = useRecord(fetchTrip, tripId);

  if (loading) return <LoadingState label="Loading trip…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!trip) return null;

  const { counts, reconciliation } = trip;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${trip.busId?.fleetNumber ?? 'Trip'} · ${trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'}`}
        description={`${trip.routeId?.name ?? ''} · ${format(new Date(trip.serviceDate), 'd MMMM yyyy')}`}
        action={
          <Button variant="secondary" icon={ArrowLeft} onClick={onBack}>
            All trips
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <StatusBadge status={trip.status} />
          <span className="font-mono text-xs text-gray-400 dark:text-gray-500">{trip.publicId}</span>
        </div>
      </PageHeader>

      {/*
        The reconciliation outcome, stated plainly. Either everyone was
        accounted for or somebody decided they would complete the trip anyway,
        and the second needs the reason visible.
      */}
      {reconciliation?.completedCleanly === false && (
        <Alert variant="error" title="Completed with students unaccounted for">
          <p>{reconciliation.overrideReason}</p>
          <p className="mt-1 text-xs">
            Overridden {reconciliation.overriddenAt && formatDistanceToNow(new Date(reconciliation.overriddenAt), { addSuffix: true })}
            {' · '}
            {reconciliation.unaccountedStudentIds?.length ?? 0} student(s)
          </p>
        </Alert>
      )}

      {/*
        `CA-08`. Beside the reconciliation rather than on a screen of its own:
        this is where somebody looks when a parent rings about Tuesday, and
        "we did tell you, at 07:52" is half the answer.
      */}
      <TripMessages tripId={tripId} />

      {reconciliation?.completedCleanly === true && (
        <Alert variant="success" title="Everyone was accounted for">
          {reconciliation.offboarded} dropped off, {reconciliation.absent} absent, of{' '}
          {reconciliation.expected} expected.
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Expected" value={counts.expected} icon={Users} />
        <StatCard label="On board" value={counts.boarded} tone="ok" />
        <StatCard label="Dropped off" value={counts.offboarded} tone="info" />
        <StatCard label="Absent" value={counts.absent} tone={counts.absent > 0 ? 'warn' : 'idle'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <dl className="grid gap-4 sm:grid-cols-2">
              <DescriptionItem label="Driver">
                {trip.driverId && `${trip.driverId.firstName} ${trip.driverId.lastName ?? ''}`.trim()}
              </DescriptionItem>
              {/*
                An empty "Caretaker" on a one-person van reads as a gap in the
                roster. It is not one: this run was crewed by the driver alone
                and the manifest was his, which is what the trip's frozen
                `crewMode` says and what this line says back.
              */}
              <DescriptionItem label="Caretaker">
                {trip.crewMode === 'DRIVER_ONLY'
                  ? 'None — driver-only vehicle'
                  : trip.caretakerId &&
                    `${trip.caretakerId.firstName} ${trip.caretakerId.lastName ?? ''}`.trim()}
              </DescriptionItem>
              <DescriptionItem label="Started">
                {trip.startedAt && format(new Date(trip.startedAt), 'HH:mm')}
              </DescriptionItem>
              <DescriptionItem label="Ended">
                {trip.endedAt && format(new Date(trip.endedAt), 'HH:mm')}
              </DescriptionItem>
              <DescriptionItem label="Vehicle check">
                {trip.checklistCompletedAt ? (
                  <span className="inline-flex items-center gap-1">
                    <ClipboardCheck className="size-3.5 text-status-ok" aria-hidden="true" />
                    {format(new Date(trip.checklistCompletedAt), 'HH:mm')}
                    {trip.checklist?.some((c) => !c.ok) && (
                      <Badge tone="warn">{trip.checklist.filter((c) => !c.ok).length} issue(s)</Badge>
                    )}
                  </span>
                ) : (
                  'Not completed'
                )}
              </DescriptionItem>
            </dl>

            {trip.checklist?.some((c) => !c.ok) && (
              <div className="mt-4 space-y-1 rounded-lg bg-status-warn-bg px-3 py-2">
                {trip.checklist
                  .filter((c) => !c.ok)
                  .map((item) => (
                    <p key={item.item} className="text-sm text-amber-900">
                      <AlertTriangle className="mr-1 inline size-3.5" aria-hidden="true" />
                      <strong>{item.item.replace(/_/g, ' ').toLowerCase()}</strong>
                      {item.note && ` — ${item.note}`}
                    </p>
                  ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Students"
            description={
              trip.crewMode === 'DRIVER_ONLY'
                ? 'As recorded by the driver.'
                : 'As recorded by the caretaker.'
            }
          />
          <CardBody className="max-h-96 overflow-y-auto p-0">
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {trip.manifest.map((row) => (
                <li key={row._id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{row.studentName}</p>
                    <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                      {row.boardedAt && `Boarded ${format(new Date(row.boardedAt), 'HH:mm')}`}
                      {row.offboardedAt && ` · dropped ${format(new Date(row.offboardedAt), 'HH:mm')}`}
                      {row.absenceReason && ` · ${row.absenceReason}`}
                      {!row.boardedAt && !row.markedAbsentAt && row.admissionNumber}
                    </p>
                  </div>
                  <StatusBadge status={row.status} />
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      {/*
        The timeline is the audit trail from docs/WORKFLOWS.md: what happened,
        in order, with who did it. This is what answers "what happened on
        Tuesday" months later.
      */}
      <Card>
        <CardHeader title="Timeline" description="Everything that happened on this trip, in order." />
        <CardBody className="p-0">
          {trip.timeline?.length === 0 ? (
            <EmptyState title="Nothing recorded yet" />
          ) : (
            <ol className="divide-y divide-gray-100 dark:divide-gray-700">
              {trip.timeline.map((entry) => (
                <li key={entry._id} className="flex gap-3 px-4 py-2.5">
                  <span className="shrink-0 font-mono text-xs tabular-nums text-gray-400 dark:text-gray-500">
                    {format(new Date(entry.at), 'HH:mm')}
                  </span>
                  <span className="shrink-0">
                    <TimelineIcon type={entry.type} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-gray-900 dark:text-gray-100">{entry.message}</p>
                    {entry.actorName && <p className="text-xs text-gray-500 dark:text-gray-400">{entry.actorName}</p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Stops" />
        <CardBody className="p-0">
          <ol className="divide-y divide-gray-100 dark:divide-gray-700">
            {trip.stops.map((stop) => (
              <li key={stop._id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-xs font-semibold tabular-nums text-gray-600 dark:text-gray-300">
                  {stop.sequence}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-gray-900 dark:text-gray-100">{stop.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-gray-500 dark:text-gray-400">
                  {trip.tripType === 'MORNING' ? stop.morningArrivalTime : stop.afternoonArrivalTime}
                </span>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>
    </div>
  );
}

/** A glance-able marker per event kind. */
function TimelineIcon({ type }) {
  if (/EMERGENCY/.test(type)) {
    return <AlertTriangle className="size-4 text-status-danger" aria-hidden="true" />;
  }
  if (/DEVIATION|GPS_LOST|OVERRIDE/.test(type)) {
    return <AlertTriangle className="size-4 text-status-warn" aria-hidden="true" />;
  }
  if (/ONBOARD|OFFBOARD|ABSENT/.test(type)) {
    return <Users className="size-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />;
  }
  if (/STOP/.test(type)) {
    return <MapPin className="size-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />;
  }
  if (/COMPLETED/.test(type)) {
    return <CheckCircle2 className="size-4 text-status-ok" aria-hidden="true" />;
  }
  return <Clock className="size-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />;
}

export default TripsPage;
