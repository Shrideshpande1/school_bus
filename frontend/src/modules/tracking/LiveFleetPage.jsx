import { useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Bus as BusIcon, Radio, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react';

import { useLiveTracking } from '../../hooks/useLiveTracking.js';
import { healthLabel, healthTone } from '../../components/map/mapStyle.js';
import { MapView } from '../../components/map/MapView.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  StatCard,
} from '../../components/ui/index.js';

/**
 * Live fleet.
 *
 * The screen a transport office leaves open all morning, so it is built around
 * exceptions rather than around the map. The counts at the top and the list on
 * the right answer "is anything wrong" without anyone having to read markers;
 * the map answers "where exactly" once something is.
 *
 * Buses that are *not* reporting are listed first and counted separately. A
 * bus missing from the map because its device died is the single most
 * important thing this page can tell someone, and it is exactly what a
 * map-only view hides.
 */
export function LiveFleetPage() {
  const { buses, locatedBuses, events, connected, error, refresh } = useLiveTracking();
  const [selectedBusId, setSelectedBusId] = useState(null);

  const summary = useMemo(() => {
    const reporting = buses.filter((b) => b.health === 'OK').length;
    const weak = buses.filter((b) => ['POOR_ACCURACY', 'STALE_WARNING'].includes(b.health)).length;
    const lost = buses.filter((b) => ['STALE_ALERT', 'STALE_CRITICAL'].includes(b.health)).length;
    const offline = buses.filter((b) => b.health === 'OFFLINE').length;

    return { total: buses.length, reporting, weak, lost, offline };
  }, [buses]);

  /** Problems first — that is the order someone scanning this page needs. */
  const sorted = useMemo(() => {
    const rank = { STALE_CRITICAL: 0, STALE_ALERT: 1, OFFLINE: 2, STALE_WARNING: 3, POOR_ACCURACY: 4, OK: 5 };
    return [...buses].sort(
      (a, b) => (rank[a.health] ?? 9) - (rank[b.health] ?? 9) || a.fleetNumber.localeCompare(b.fleetNumber),
    );
  }, [buses]);

  const deviations = events.filter((e) => e.type === 'ROUTE_DEVIATION');

  if (error) return <ErrorState error={error} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Live fleet"
        description="Where every bus is, right now"
        action={
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400">
              <Radio
                className={`size-3.5 ${connected ? 'text-status-ok' : 'text-gray-400 dark:text-gray-500'}`}
                aria-hidden="true"
              />
              {connected ? 'Live' : 'Reconnecting…'}
            </span>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={refresh}>
              Refresh
            </Button>
          </div>
        }
      />

      {!connected && (
        <Alert variant="warning" title="Reconnecting">
          Positions shown may be a few moments old.
        </Alert>
      )}

      {deviations.length > 0 && (
        <Alert variant="error" title={`${deviations.length} bus off route`}>
          {deviations.map((d) => `${d.fleetNumber} (${d.distance} m)`).join(', ')}
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Buses" value={summary.total} icon={BusIcon} />
        <StatCard label="Reporting" value={summary.reporting} tone="ok" />
        <StatCard label="Weak signal" value={summary.weak} tone="warn" />
        <StatCard
          label="Not reporting"
          value={summary.lost + summary.offline}
          tone="danger"
          icon={WifiOff}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/*
          `flex` plus `h-full` on the map so it fills whatever height the row
          takes. The bus list beside it grows with the fleet, and a fixed map
          height leaves a band of white under the map once there are more than a
          handful of buses.
        */}
        <Card className="flex overflow-hidden lg:col-span-2">
          <div className="h-full min-h-[28rem] w-full">
            {locatedBuses.length === 0 ? (
              <EmptyState
                icon={WifiOff}
                title="No buses are reporting"
                description="Positions appear here once a trip is running and a crew device is sending its location."
              />
            ) : (
              <MapView
                buses={locatedBuses}
                followBusId={selectedBusId}
                center={{ lat: locatedBuses[0].lat, lng: locatedBuses[0].lng }}
              />
            )}
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Buses" description="Anything needing attention is listed first." />
          <CardBody className="max-h-[32rem] min-h-0 flex-1 overflow-y-auto p-0">
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {sorted.map((bus) => {
                const selected = bus.id === selectedBusId;
                const locatable = Number.isFinite(bus.lat);

                return (
                  <li key={bus.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedBusId(selected ? null : bus.id)}
                      disabled={!locatable}
                      aria-pressed={selected}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors disabled:cursor-default ${
                        selected ? 'bg-brand-50' : 'hover:bg-gray-50 dark:bg-gray-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-gray-900 dark:text-gray-100">{bus.fleetNumber}</p>
                        <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                          {bus.speed != null && bus.health === 'OK'
                            ? `${Math.round(bus.speed)} km/h`
                            : bus.ageSeconds != null
                              ? `Last seen ${bus.ageSeconds}s ago`
                              : 'No position yet'}
                        </p>
                      </div>
                      <Badge tone={healthTone(bus.health)} dot>
                        {healthLabel(bus.health)}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      </div>

      {events.length > 0 && (
        <Card>
          <CardHeader title="Recent activity" description="Stop arrivals and route alerts." />
          <CardBody className="max-h-64 overflow-y-auto p-0">
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {events.map((event) => (
                <li key={event.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                  {event.type === 'ROUTE_DEVIATION' ? (
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-danger" aria-hidden="true" />
                  ) : (
                    <BusIcon className="mt-0.5 size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-gray-900 dark:text-gray-100">
                      <span className="font-medium">{event.fleetNumber}</span>{' '}
                      {describeEvent(event)}
                    </p>
                    {event.at && (
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {formatDistanceToNow(new Date(event.at), { addSuffix: true })}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/** Enum names are for the wire; this is what a person reads. */
const describeEvent = (event) =>
  ({
    STOP_APPROACHING: `is approaching ${event.stop?.name}`,
    BUS_AT_STOP: `arrived at ${event.stop?.name}`,
    BUS_LEFT_STOP: `left ${event.stop?.name}`,
    ROUTE_DEVIATION: `is ${event.distance} m off its route`,
    ROUTE_DEVIATION_RESOLVED: 'is back on its route',
  })[event.type] ?? event.type;

export default LiveFleetPage;
