import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, UserPlus } from 'lucide-react';

import { trips as tripsApi, drivers as driversApi, caretakers as caretakersApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Drawer,
  LoadingState,
  Select,
} from '../../components/ui/index.js';

/**
 * Can the day run, and what is stopping it?
 *
 * The product could be set up in any order and never said when the pieces
 * failed to meet. A bus with no driver still produced a scheduled trip; the
 * trip belonged to nobody, so the crew app showed the driver an empty day and
 * no start button, and no screen anywhere said why. The office's only clue was
 * a row on a board that looked perfectly normal.
 *
 * This is that missing screen: one line per vehicle, in the order the work is
 * actually done — route, stops, driver, caretaker, children — and every
 * missing piece carries the link that fixes it. A school that reads top to
 * bottom and clears every red line has a day that will run, and knows it
 * before anybody is standing at a bus.
 */
export function DayReadiness({ serviceDate, onChanged }) {
  const { can } = usePermission();
  const [assigning, setAssigning] = useState(null);

  const fetch = useCallback(() => tripsApi.readiness({ serviceDate }), [serviceDate]);
  const { data, loading, error, reload } = useRecord(fetch, `readiness:${serviceDate}`);

  if (loading && !data) return <LoadingState label="Checking the day…" />;
  // Silent on failure: this panel explains the day, and a school whose
  // administrator cannot read it should still see the trips below.
  if (error || !data) return null;

  const { summary, buses, holiday, operatingDay, school } = data;
  const schoolBlockers = school?.blockers ?? [];
  const blocked = buses.filter((b) => !b.ready);
  const needCrew = buses.flatMap((b) =>
    b.trips.filter((t) => !t.hasCrew).map((t) => ({ ...t, bus: b })),
  );

  const allClear =
    schoolBlockers.length === 0 &&
    blocked.length === 0 &&
    needCrew.length === 0 &&
    summary.tripsExisting > 0;

  return (
    <Card>
      <CardHeader
        title="Before the buses go"
        description="Every piece a trip needs, and where to add the ones that are missing"
        action={
          <div className="flex items-center gap-2">
            {/*
              This panel names what is missing; it does not explain why the
              order exists. Somebody reading a red line for the first time
              usually wants both, and this is the one screen in the product
              where we know they are stuck.
            */}
            <Link
              to="/manual#create-a-trip"
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 underline dark:text-brand-300"
            >
              <BookOpen className="h-3 w-3" aria-hidden />
              How a day gets on the road
            </Link>

            <Badge tone={allClear ? 'ok' : blocked.length ? 'danger' : 'warn'}>
              {summary.ready} of {summary.total} buses ready
            </Badge>
          </div>
        }
      />

      <CardBody className="space-y-3">
        {holiday && (
          <Alert variant="info" title={`${holiday} is a declared holiday`}>
            The buses are not running, so no trips are created for this date.
          </Alert>
        )}

        {!operatingDay && !holiday && (
          <Alert variant="info" title="Not an operating day">
            This weekday is not in the school’s operating days, so trips are not created
            automatically. Change it in Settings, or create them by hand below.
          </Alert>
        )}

        {/*
          The campus itself, before any vehicle. A school that is not on the
          map cannot have a run that ends anywhere, and no distance between a
          child's home and their stop can be measured, so this line sits above
          the fleet rather than being repeated against every bus in it.
        */}
        {schoolBlockers.map((b) => (
          <Alert key={b.code} variant="error" title={b.label}>
            <p>{b.detail}</p>
            <Link
              to={b.fix}
              className="mt-2 inline-flex items-center gap-1 text-sm text-brand-700 underline dark:text-brand-300"
            >
              {b.fixLabel}
              <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          </Alert>
        ))}

        {allClear && (
          <Alert variant="success" title="Everything is in place">
            Each bus has a route, a crew and a trip. The driver completes the vehicle check in
            the crew app, and then the Start trip button appears for them.
          </Alert>
        )}

        {/*
          Trips that exist but belong to nobody. First, because it is the one
          problem that is invisible everywhere else: the board shows a trip, the
          crew app shows an empty day, and neither says a word about the other.
        */}
        {needCrew.length > 0 && (
          <Alert variant="error" title={`${needCrew.length} trip${needCrew.length === 1 ? '' : 's'} with nobody on them`}>
            <p>
              A trip is matched to a crew member by name. Until a driver is named on it, nobody
              sees it in the crew app and nobody can start it.
            </p>

            <ul className="mt-2 space-y-2">
              {needCrew.map((trip) => (
                <li key={trip.tripId} className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">
                    {trip.bus.fleetNumber} · {trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'}{' '}
                    <span className="text-gray-500 dark:text-gray-400">{trip.publicId}</span>
                  </span>

                  {can(P.TRIP_CREATE) && (
                    <Button size="sm" icon={UserPlus} onClick={() => setAssigning(trip)}>
                      Assign crew
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        )}

        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {buses.map((bus) => (
            <BusRow key={bus.busId} bus={bus} />
          ))}
        </ul>

        {buses.length === 0 && (
          <Alert variant="warning" title="No buses yet">
            A day starts with a vehicle. <Link className="underline" to="/buses">Add a bus</Link>,
            then give it a route and a crew.
          </Alert>
        )}
      </CardBody>

      {assigning && (
        <AssignCrewDrawer
          trip={assigning}
          onClose={() => setAssigning(null)}
          onSaved={() => {
            setAssigning(null);
            reload();
            onChanged?.();
          }}
        />
      )}
    </Card>
  );
}

/** One vehicle, and what it still needs. */
function BusRow({ bus }) {
  const ok = bus.ready;

  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <span className="mt-0.5 shrink-0">
        {ok ? (
          <CheckCircle2 className="h-5 w-5 text-status-ok" aria-hidden />
        ) : (
          <AlertTriangle className="h-5 w-5 text-status-warn" aria-hidden />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p className="font-medium text-gray-900 dark:text-gray-100">
          {bus.fleetNumber}
          <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
            {bus.route?.name ?? 'no route'}
            {bus.driver && ` · ${bus.driver.name}`}
            {bus.caretaker && ` · ${bus.caretaker.name}`}
          </span>
        </p>

        {ok ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {bus.trips.length > 0
              ? `${bus.trips.length} trip${bus.trips.length === 1 ? '' : 's'} on this date · ${bus.studentCount} child${bus.studentCount === 1 ? '' : 'ren'}`
              : 'Ready — no trip created for this date yet'}
          </p>
        ) : (
          <ul className="mt-1 space-y-1">
            {bus.blockers.map((b) => (
              <li key={b.code} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-status-warn">{b.detail}</span>
                <Link
                  to={b.fix}
                  className="inline-flex items-center gap-1 text-brand-700 underline dark:text-brand-300"
                >
                  {b.fixLabel}
                  <ArrowRight className="h-3 w-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}

        {/* A warning is worth saying once, under the blockers, never instead of them. */}
        {ok &&
          bus.warnings.map((w) => (
            <p key={w.code} className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {w.detail}{' '}
              <Link to={w.fix} className="underline">
                {w.fixLabel}
              </Link>
            </p>
          ))}
      </div>
    </li>
  );
}

/**
 * Put a crew on a trip that has none.
 *
 * Only offered before the trip starts — afterwards the names on it are the
 * record of who took the children, not a plan anybody may edit.
 */
function AssignCrewDrawer({ trip, onClose, onSaved }) {
  const dispatch = useDispatch();
  const [driverId, setDriverId] = useState(trip.bus.driver?.id ?? '');
  const [caretakerId, setCaretakerId] = useState(trip.bus.caretaker?.id ?? '');

  const fetchCrew = useCallback(
    () =>
      Promise.all([
        driversApi.list({ limit: 100 }).catch(() => ({ data: [] })),
        caretakersApi.list({ limit: 100 }).catch(() => ({ data: [] })),
      ]).then(([d, c]) => ({ drivers: d.data ?? [], caretakers: c.data ?? [] })),
    [],
  );

  const { data: crew, loading } = useRecord(fetchCrew, 'crew-for-assignment');

  const driverOnly = trip.bus.crewMode === 'DRIVER_ONLY';

  const save = useMutation(() =>
    tripsApi.assignCrew(trip.tripId, {
      ...(driverId ? { driverId } : {}),
      ...(driverOnly ? {} : { caretakerId: caretakerId || null }),
    }),
  );

  const submit = async () => {
    const result = await save.run();
    if (!result.ok) return;

    dispatch(addToast({ message: `${trip.bus.fleetNumber} is crewed.`, variant: 'success' }));
    onSaved?.();
  };

  const people = (list) =>
    (list ?? []).map((p) => ({
      value: p._id,
      label: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || p.publicId,
    }));

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Crew for ${trip.bus.fleetNumber}`}
      description={`${trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'} · ${trip.publicId}`}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={save.loading} disabled={!driverId}>
            Save crew
          </Button>
        </>
      }
    >
      {loading ? (
        <LoadingState label="Loading people…" />
      ) : (
        <div className="space-y-4">
          {save.error && (
            <Alert variant="error" correlationId={save.error.correlationId}>
              {save.error.message}
            </Alert>
          )}

          <Select
            label="Driver"
            required
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            options={[{ value: '', label: 'Choose a driver' }, ...people(crew?.drivers)]}
            hint="The driver sees this trip in the crew app and completes the vehicle check."
          />

          {driverOnly ? (
            <Alert variant="info" title="This bus runs with a driver only">
              Nobody else is aboard, so the driver records attendance on this vehicle.
            </Alert>
          ) : (
            <Select
              label="Caretaker"
              required
              value={caretakerId}
              onChange={(e) => setCaretakerId(e.target.value)}
              options={[{ value: '', label: 'Choose a caretaker' }, ...people(crew?.caretakers)]}
              hint="On a bus with a caretaker, only they may mark children on and off."
            />
          )}
        </div>
      )}
    </Drawer>
  );
}

export default DayReadiness;
