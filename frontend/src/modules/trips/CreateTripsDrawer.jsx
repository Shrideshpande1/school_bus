import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { AlertCircle, Check, SkipForward } from 'lucide-react';

import { buses as busesApi, trips as tripsApi, drivers as driversApi, caretakers as caretakersApi } from '../../api/resources.js';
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

  const save = useMutation(() => {
    const payload = [...chosen]
      .map((busId) => ({
        busId,
        routeId: routeByBus[busId],
        fleetNumber: fleet.find((b) => b._id === busId)?.fleetNumber,
      }))
      .filter((b) => b.routeId);

    return tripsApi.createMany(payload, {
      serviceDate,
      tripType,
      ...(assigned.driverId ? { driverId: assigned.driverId } : {}),
      ...(assigned.caretakerId ? { caretakerId: assigned.caretakerId } : {}),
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

  const runnable = [...chosen].filter((id) => routeByBus[id]);
  const withoutRoute = fleet?.filter((b) => !routeByBus[b._id]) ?? [];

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
            <Button onClick={submit} loading={save.loading} disabled={runnable.length === 0}>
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

            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {fleet?.map((bus) => (
                <li key={bus._id} className="flex flex-wrap items-center gap-3 py-2">
                  <Checkbox
                    label={bus.fleetNumber}
                    checked={chosen.has(bus._id)}
                    onChange={() => toggle(bus._id)}
                    className="min-w-32"
                  />
                  <span className="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">
                    {bus.defaultRouteId?.name ?? (
                      <span className="text-status-warn dark:text-status-warn-dk">
                        No route set
                      </span>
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
    </div>
  );
}

export default CreateTripsDrawer;
