import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bus as BusIcon, MapPin, Radio } from 'lucide-react';

import { family } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { useLiveTracking } from '../../hooks/useLiveTracking.js';
import { MapView } from '../../components/map/MapView.jsx';
import { healthLabel, healthTone } from '../../components/map/mapStyle.js';
import {
  Alert,
  Badge,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
} from '../../components/ui/index.js';

/**
 * A parent's live view of their child's bus.
 *
 * docs/SECURITY.md: never expose a global bus map to parents. This page asks
 * the socket to watch exactly one bus — the one carrying this child today — and
 * the server refuses anything else. The fleet is not fetched, not filtered on
 * the client, and not present in any payload this page receives.
 *
 * The map is secondary. A parent mostly wants to know whether their child is
 * aboard and roughly when the bus arrives, which is why those are stated in
 * words above it.
 */
export function FamilyTrackPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedChildId = searchParams.get('child');

  const fetchChildren = useCallback(() => family.children(), []);
  const { data: children, loading, error, reload } = useRecord(fetchChildren, 'me');

  const child = useMemo(() => {
    if (!children?.length) return null;
    return children.find((c) => c.publicId === selectedChildId) ?? children[0];
  }, [children, selectedChildId]);

  const assignment = child?.assignments?.[0];
  const busId = assignment?.busId?._id ?? assignment?.busId ?? null;

  // Only this bus. The hook subscribes to it and the server authorises it.
  const busIds = useMemo(() => (busId ? [String(busId)] : []), [busId]);
  const { buses, locatedBuses, connected, error: liveError } = useLiveTracking({
    busIds,
    enabled: Boolean(busId),
  });

  const [watchRefused, setWatchRefused] = useState(false);

  useEffect(() => {
    // A refusal is usually benign: the trip ended while the tab was open.
    setWatchRefused(Boolean(liveError));
  }, [liveError]);

  if (loading) return <LoadingState label="Loading…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!children?.length) {
    return (
      <EmptyState
        title="No children linked"
        description="Contact your school office to have your children linked to this account."
      />
    );
  }

  if (!assignment) {
    return (
      <div className="space-y-4">
        <ChildPicker children={children} child={child} onChange={(id) => setSearchParams({ child: id })} />
        <EmptyState
          icon={BusIcon}
          title="No bus assigned"
          description={`${child.firstName} has not been assigned to a bus yet. The school office arranges this.`}
        />
      </div>
    );
  }

  /*
   * The bus this child is on. `buses` only ever contains buses the server let
   * us watch, so this is a lookup rather than a filter — there is nothing else
   * in it to filter out.
   */
  const bus = buses.find((b) => String(b.id) === String(busId));
  const located = locatedBuses.find((b) => String(b.id) === String(busId));

  const stops = (assignment.routeId?.stops ?? []).map((stop) => ({
    id: stop._id,
    name: stop.name,
    lat: stop.coordinates?.lat,
    lng: stop.coordinates?.lng,
    sequence: stop.sequence,
    radius: stop.geofenceRadiusMeters,
  }));

  return (
    <div className="space-y-4">
      <PageHeader title={`${child.firstName}'s bus`} description={assignment.busId?.fleetNumber}>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {bus && (
            <Badge tone={healthTone(bus.health)} dot>
              {healthLabel(bus.health)}
            </Badge>
          )}
          {assignment.kind === 'TEMPORARY' && <Badge tone="warn">Replacement bus</Badge>}
        </div>
      </PageHeader>

      {children.length > 1 && (
        <ChildPicker children={children} child={child} onChange={(id) => setSearchParams({ child: id })} />
      )}

      {watchRefused && (
        <Alert variant="info" title="Not currently tracking">
          This bus is not running a trip at the moment. Live tracking starts when the trip begins.
        </Alert>
      )}

      {!connected && !watchRefused && (
        <Alert variant="warning" title="Reconnecting">
          The position shown may be a few moments old.
        </Alert>
      )}

      <Card className="overflow-hidden">
        <div className="h-80">
          {located ? (
            <MapView
              buses={[located]}
              stops={stops}
              followBusId={String(busId)}
              center={{ lat: located.lat, lng: located.lng }}
              zoom={15}
            />
          ) : (
            <EmptyState
              icon={Radio}
              title="The bus is not reporting"
              description="Its position will appear here once the trip starts and the bus begins moving."
            />
          )}
        </div>
      </Card>

      <Card>
        <CardBody>
          <dl className="space-y-3 text-sm">
            <div className="flex items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
              <div>
                <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Pickup stop</dt>
                <dd className="font-medium text-gray-900 dark:text-gray-100">
                  {assignment.pickupStopId?.name ?? 'Your assigned stop'}
                </dd>
              </div>
            </div>

            {bus?.speed != null && bus.health === 'OK' && (
              <div className="flex items-start gap-2">
                <BusIcon className="mt-0.5 size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
                <div>
                  <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Travelling at</dt>
                  <dd className="font-medium text-gray-900 dark:text-gray-100">{Math.round(bus.speed)} km/h</dd>
                </div>
              </div>
            )}
          </dl>

          {/*
            Stated rather than implied: a parent should know the position is a
            few seconds behind, so a bus that appears not to have moved is not
            immediately alarming.
          */}
          <p className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-3 text-xs text-gray-500 dark:text-gray-400">
            Positions update every few seconds. Boarding and drop-off are confirmed by the
            caretaker on the bus, not by the map.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}

function ChildPicker({ children, child, onChange }) {
  return (
    <Select
      aria-label="Choose a child"
      value={child?.publicId ?? ''}
      onChange={(e) => onChange(e.target.value)}
      options={children.map((c) => ({
        value: c.publicId,
        label: `${c.firstName} ${c.lastName ?? ''}`.trim(),
      }))}
    />
  );
}

export default FamilyTrackPage;
