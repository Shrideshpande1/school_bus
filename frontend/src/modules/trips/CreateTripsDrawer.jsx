import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { AlertCircle, Check, SkipForward } from 'lucide-react';

import {
  buses as busesApi,
  trips as tripsApi,
  drivers as driversApi,
  caretakers as caretakersApi,
  calendar as calendarApi,
} from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Input,
  LoadingState,
  Select,
} from '../../components/ui/index.js';

/**
 * Create a day's trips.
 *
 * `POST /trips` has existed since M4 and nothing called it, so trips could only
 * be created by `npm run seed:trip` — a school could not run a day from the
 * product at all. This is the screen that was missing.
 *
 * It creates one run **per bus**, because that is what a trip is: one vehicle,
 * one route, one direction. A morning for a fleet of eight is eight records,
 * and the usual case is wanting all of them, so the buses are pre-selected and
 * pre-filled with the route each one usually runs.
 *
 * There is no bulk endpoint, so this is several calls. It reports per bus
 * rather than failing the lot — the same contract the offline attendance sync
 * uses, for the same reason: one bad row must not lose the other seven. A trip
 * that already exists is a **skip**, not an error; the unique index on
 * `{schoolId, busId, serviceDate, tripType}` is what makes creating a morning
 * run twice impossible, and reporting that as a failure would be misleading.
 */
export function CreateTripsDrawer({ serviceDate: initialDate, onClose, onCreated }) {
  const dispatch = useDispatch();

  const [serviceDate, setServiceDate] = useState(
    () => initialDate ?? format(new Date(), 'yyyy-MM-dd'),
  );
  const [tripType, setTripType] = useState('MORNING');
  const [fleet, setFleet] = useState(null);
  const [chosen, setChosen] = useState(() => new Set());
  const [routeByBus, setRouteByBus] = useState({});
  const [crew, setCrew] = useState({ drivers: [], caretakers: [] });
  const [assigned, setAssigned] = useState({});
  const [outcome, setOutcome] = useState(null);

  /*
   * `SC-27`. The server refuses a trip on a declared holiday and says to
   * create it anyway if this is an exception — advice that was impossible to
   * take, because the override existed in the service and on no route. Asking
   * here means the refusal is explained before eight requests fail, rather
   * than eight times afterwards.
   */
  const [holiday, setHoliday] = useState(null);
  const [allowOnHoliday, setAllowOnHoliday] = useState(false);

  useEffect(() => {
    Promise.all([
      busesApi.list({ limit: 100 }),
      driversApi.list({ limit: 100 }).catch(() => ({ data: [] })),
      caretakersApi.list({ limit: 100 }).catch(() => ({ data: [] })),
    ])
      .then(([busRes, driverRes, caretakerRes]) => {
        const usable = busRes.data.filter((b) => b.isActive !== false);
        setFleet(usable);
        // Everything that has a route to run is selected: the common case is
        // "create today", not "create today for bus three".
        setChosen(new Set(usable.filter((b) => b.defaultRouteId).map((b) => b._id)));
        setRouteByBus(
          Object.fromEntries(
            usable.map((b) => [b._id, b.defaultRouteId?._id ?? b.defaultRouteId ?? '']),
          ),
        );
        setCrew({ drivers: driverRes.data ?? [], caretakers: caretakerRes.data ?? [] });
      })
      .catch(() => setFleet([]));
  }, []);

  /*
   * What each bus is still missing, for the date being created.
   *
   * The server now refuses a trip with no crew, which is the right rule and a
   * miserable way to learn it: eight requests, eight conflicts, and a list of
   * red rows. Asking first turns the same rule into a sentence next to the bus
   * and a link to the screen that fixes it.
   */
  const [readiness, setReadiness] = useState(null);

  useEffect(() => {
    let live = true;
    setReadiness(null);

    tripsApi
      .readiness({ serviceDate })
      .then((data) => live && setReadiness(data))
      .catch(() => live && setReadiness(null));

    return () => {
      live = false;
    };
  }, [serviceDate]);

  useEffect(() => {
    let live = true;
    setAllowOnHoliday(false);

    calendarApi
      .holidays({ from: serviceDate, to: serviceDate })
      .then((rows) => live && setHoliday((rows ?? []).find((h) => h.affectsTransport) ?? null))
      // A school whose administrator cannot read the calendar still gets the
      // server's refusal; it is the warning that is missing, not the rule.
      .catch(() => live && setHoliday(null));

    return () => {
      live = false;
    };
  }, [serviceDate]);

  /*
   * How many of the chosen vehicles carry no caretaker. Shown beside the
   * caretaker select so a mixed fleet explains itself before the batch runs,
   * rather than leaving an office to wonder why two of eight trips came back
   * crewed differently from what they picked.
   */
  const vansChosen = (fleet ?? []).filter(
    (b) => chosen.has(b._id) && b.crewMode === 'DRIVER_ONLY',
  ).length;

  const save = useMutation(() => {
    const payload = [...chosen]
      .filter((busId) => !notReady(busId))
      .map((busId) => {
        const bus = fleet.find((b) => b._id === busId);

        return {
          busId,
          routeId: routeByBus[busId],
          fleetNumber: bus?.fleetNumber,
          /*
           * A one-person van takes no caretaker, whatever is picked above.
           *
           * The crew chosen here applies to every bus in the batch, and a
           * mixed fleet is the normal case — four coaches and two minivans.
           * Sending the caretaker to the vans would have the server refuse
           * them as a conflict, and `createMany` reports a conflict as
           * "already exists", so the morning's vans would silently not be
           * created. `undefined` is dropped from the JSON body, which leaves
           * the van's trip with a driver and no caretaker, which is the point.
           */
          ...(bus?.crewMode === 'DRIVER_ONLY' ? { caretakerId: undefined } : {}),
        };
      })
      .filter((b) => b.routeId);

    return tripsApi.createMany(payload, {
      serviceDate,
      tripType,
      ...(assigned.driverId ? { driverId: assigned.driverId } : {}),
      ...(assigned.caretakerId ? { caretakerId: assigned.caretakerId } : {}),
      ...(allowOnHoliday ? { allowOnHoliday: true } : {}),
    });
  });

  const submit = async () => {
    const result = await save.run();
    if (!result.ok) return;

    setOutcome(result.data);

    const { created = 0 } = result.data.summary;
    if (created > 0) {
      dispatch(
        addToast({
          message: `${created} trip${created === 1 ? '' : 's'} created.`,
          variant: 'success',
        }),
      );
      onCreated?.(serviceDate);
    }
  };

  const toggle = (busId) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(busId)) next.delete(busId);
      else next.add(busId);
      return next;
    });

  const blockersByBus = new Map(
    (readiness?.buses ?? []).map((b) => [b.busId, b.blockers ?? []]),
  );
  const notReady = (busId) => (blockersByBus.get(busId) ?? []).length > 0;

  /*
   * A bus that cannot run is not in the batch, whatever the checkbox says.
   * Readiness arrives after the fleet does, so the pre-selection above is made
   * before this is known — filtering here rather than unticking boxes keeps
   * the two from fighting while the panel loads.
   */
  const runnable = [...chosen].filter((id) => routeByBus[id] && !notReady(id));
  const withoutRoute = fleet?.filter((b) => !routeByBus[b._id]) ?? [];
  const blockedCount = (fleet ?? []).filter((b) => notReady(b._id)).length;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Create trips"
      description="One run per bus, for a date and a direction"
      size="lg"
      footer={
        outcome ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="cancel" onClick={onClose} disabled={save.loading}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              loading={save.loading}
              disabled={runnable.length === 0 || (Boolean(holiday) && !allowOnHoliday)}
            >
              {runnable.length === 0
                ? 'Choose a bus'
                : `Create ${runnable.length} trip${runnable.length === 1 ? '' : 's'}`}
            </Button>
          </>
        )
      }
    >
      {outcome ? (
        <Outcome outcome={outcome} />
      ) : (
        <div className="space-y-4">
          {save.error && (
            <Alert variant="error" correlationId={save.error.correlationId}>
              {save.error.message}
            </Alert>
          )}

          {holiday && (
            <Alert variant="warning" title={`${holiday.name} is a declared holiday`}>
              <p>The buses are not running that day, so no trips should normally exist for it.</p>
              <Checkbox
                className="mt-2"
                label="Create them anyway"
                hint="For an exception, such as an exam shuttle. It is recorded against the trip."
                checked={allowOnHoliday}
                onChange={(e) => setAllowOnHoliday(e.target.checked)}
              />
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              type="date"
              label="Service date"
              required
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
            />
            <Select
              label="Direction"
              required
              value={tripType}
              onChange={(e) => setTripType(e.target.value)}
              options={[
                { value: 'MORNING', label: 'Morning — collection' },
                { value: 'AFTERNOON', label: 'Afternoon — drop-off' },
                { value: 'SPECIAL', label: 'Special' },
              ]}
            />
          </div>

          {/*
            Crew here is optional and applies to every trip created. Most
            schools run the same pairing daily; a trip that needs a different
            driver is edited on the trip itself.
          */}
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Driver"
              placeholder="Assign later"
              value={assigned.driverId ?? ''}
              onChange={(e) => setAssigned((a) => ({ ...a, driverId: e.target.value }))}
              options={crew.drivers.map((d) => ({
                value: d._id,
                label: `${d.firstName} ${d.lastName ?? ''}`.trim(),
              }))}
            />
            <Select
              label="Caretaker"
              placeholder="Assign later"
              hint={
                vansChosen > 0
                  ? `${vansChosen} driver-only vehicle${vansChosen === 1 ? '' : 's'} in this batch will be created without one.`
                  : undefined
              }
              value={assigned.caretakerId ?? ''}
              onChange={(e) => setAssigned((a) => ({ ...a, caretakerId: e.target.value }))}
              options={crew.caretakers.map((c) => ({
                value: c._id,
                label: `${c.firstName} ${c.lastName ?? ''}`.trim(),
              }))}
            />
          </div>

          <fieldset className="space-y-2 rounded border border-gray-200 p-3 dark:border-gray-700">
            <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-200">
              Buses
            </legend>

            {fleet === null && <LoadingState label="Loading the fleet…" />}

            {fleet?.length === 0 && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                No buses yet. Add one before creating trips.
              </p>
            )}

            {withoutRoute.length > 0 && (
              <Alert variant="warning" title={`${withoutRoute.length} bus(es) have no usual route`}>
                A trip needs a route. Set one on the bus, or pick a route for it below.
              </Alert>
            )}

            {blockedCount > 0 && (
              <Alert
                variant="warning"
                title={`${blockedCount} bus${blockedCount === 1 ? '' : 'es'} cannot run yet`}
              >
                They are listed below with what is missing. A trip is only created for a bus that
                has a route and a crew — one without a crew would never reach anybody’s phone.
              </Alert>
            )}

            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {fleet?.map((bus) => (
                <li key={bus._id} className="flex flex-wrap items-center gap-3 py-2">
                  <Checkbox
                    label={bus.fleetNumber}
                    checked={chosen.has(bus._id) && !notReady(bus._id)}
                    disabled={notReady(bus._id)}
                    onChange={() => toggle(bus._id)}
                    className="min-w-32"
                  />
                  <span className="min-w-0 flex-1 text-xs text-gray-500 dark:text-gray-400">
                    {notReady(bus._id) ? (
                      <span className="text-status-warn dark:text-status-warn-dk">
                        {(blockersByBus.get(bus._id) ?? []).map((b) => b.detail).join(' ')}
                      </span>
                    ) : (
                      bus.defaultRouteId?.name ?? (
                        <span className="text-status-warn dark:text-status-warn-dk">
                          No route set
                        </span>
                      )
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </fieldset>
        </div>
      )}
    </Drawer>
  );
}

/**
 * What happened, per bus.
 *
 * Shown instead of a toast because eight trips can have three outcomes, and
 * "3 created, 4 already existed, 1 failed" is only useful if you can see which
 * was which.
 */
function Outcome({ outcome }) {
  const { results, summary } = outcome;

  const tone = { created: 'ok', exists: 'idle', failed: 'danger' };
  const icon = { created: Check, exists: SkipForward, failed: AlertCircle };
  const label = { created: 'Created', exists: 'Already existed', failed: 'Failed' };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {['created', 'exists', 'failed'].map(
          (k) =>
            summary[k] > 0 && (
              <Badge key={k} tone={tone[k]}>
                {summary[k]} {label[k].toLowerCase()}
              </Badge>
            ),
        )}
      </div>

      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {results.map((r) => {
          const Icon = icon[r.status];
          return (
            <li key={r.busId} className="flex items-start gap-3 py-2">
              <Icon
                className={`mt-0.5 size-4 shrink-0 ${
                  r.status === 'created'
                    ? 'text-status-ok'
                    : r.status === 'failed'
                      ? 'text-status-danger'
                      : 'text-gray-400'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {r.fleetNumber ?? 'Bus'}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {r.status === 'created'
                    ? `Trip ${r.trip?.publicId ?? 'created'}`
                    : (r.message ?? label[r.status])}
                </p>
              </div>
            </li>
          );
        })}
      </ul>

      {/*
        What happens next, said once and in order.

        A trip existing is the middle of the job, not the end of it, and the
        rest of it happens on somebody else's phone. Without this, the office
        creates a morning and has no idea why nothing moves — the crew have to
        sign in and do the vehicle check before any Start button exists.
      */}
      {summary.created > 0 && (
        <Alert variant="info" title="What happens next">
          <ol className="ml-4 list-decimal space-y-1 text-sm">
            <li>The driver and caretaker sign in to the crew app on their phones.</li>
            <li>The driver completes the vehicle check for the bus.</li>
            <li>
              <strong>Start trip</strong> then appears for them. Only the crew named on a trip
              can start it.
            </li>
            <li>You can follow it from Live fleet, and the whole run stays on Trips.</li>
          </ol>
        </Alert>
      )}
    </div>
  );
}

export default CreateTripsDrawer;
