import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { Bus as BusIcon, CheckCircle2, Radio, Users, WifiOff } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord } from '../../hooks/useResource.js';
import { useLiveNotifications } from '../../hooks/useLiveNotifications.js';
import { useAuth } from '../../hooks/useAuth.js';
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../../components/ui/index.js';

/**
 * The operations dashboard.
 *
 * What someone standing at a transport desk at 07:30 needs, in that order: is
 * anything wrong, are the buses moving, are the children accounted for. Totals
 * that never change sit at the bottom, because they are context rather than
 * information.
 *
 * On a quiet morning the top of this page is empty. That is the design — a
 * dashboard with a permanent row of warnings is a dashboard nobody reads.
 */
export function OperationsDashboard() {
  const { user } = useAuth();

  const fetchSummary = useCallback(() => api.get('/dashboard/operations').then(unwrap), []);
  const { data, loading, error, reload } = useRecord(fetchSummary, 'operations');

  /** An emergency or a stale bus arrives as a notification; refresh on it. */
  useLiveNotifications({ onNotification: reload });

  if (loading) return <LoadingState label="Loading today’s operations…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return null;

  const { trips, students, fleet, safety, totals } = data;
  const nothingToday = trips.total === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Good ${partOfDay()}, ${user?.firstName ?? ''}`.trim()}
        description={user?.school?.name}
      />

      {/* Anything wrong, first and unmissable. */}
      <ProblemBanners safety={safety} fleet={fleet} />

      {nothingToday ? (
        <Card>
          <EmptyState
            icon={BusIcon}
            title="No trips today"
            description="Create today's trips from the Trips screen, or they can be scheduled in advance."
          />
        </Card>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Today</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Trips running"
                value={trips.running}
                tone={trips.running > 0 ? 'ok' : 'idle'}
                icon={Radio}
                hint={`${trips.completed} completed of ${trips.total}`}
              />
              <StatCard
                label="Students on board"
                value={students.onboard}
                tone="info"
                icon={Users}
                hint={`${students.offboarded} dropped off`}
              />
              <StatCard
                label="Still to board"
                value={students.awaiting}
                tone="idle"
                hint={`${students.expected} expected today`}
              />
              <StatCard
                label="Absent"
                value={students.absent}
                tone={students.absent > 0 ? 'warn' : 'idle'}
              />
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Fleet</h2>
              <Link to="/live" className="text-sm text-brand-700 underline underline-offset-2">
                Live map
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Buses" value={fleet.total} icon={BusIcon} />
              <StatCard label="Reporting" value={fleet.reporting} tone="ok" />
              <StatCard label="Weak signal" value={fleet.weakSignal} tone="warn" />
              <StatCard label="Not reporting" value={fleet.notReporting} tone="danger" icon={WifiOff} />
            </div>
          </section>

          <Card>
            <CardHeader
              title="Today's trips"
              action={
                <Link to="/trips" className="text-sm text-brand-700 underline underline-offset-2">
                  All trips
                </Link>
              }
            />
            <CardBody className="p-0">
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {trips.items.map((trip) => (
                  <li key={trip.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-gray-900 dark:text-gray-100">
                        {trip.fleetNumber ?? 'Bus'}
                        <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
                          {trip.routeName}
                        </span>
                      </p>
                      <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                        {trip.tripType === 'MORNING' ? 'Morning' : 'Afternoon'} · {trip.publicId}
                        {trip.startedAt &&
                          ` · started ${formatDistanceToNow(new Date(trip.startedAt), { addSuffix: true })}`}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {/*
                        A trip completed with a child unaccounted for is called
                        out here rather than left in a list nobody opens.
                      */}
                      {trip.completedCleanly === false && (
                        <Badge tone="danger" dot>
                          Override
                        </Badge>
                      )}
                      {trip.completedCleanly === true && (
                        <CheckCircle2 className="size-4 text-status-ok" aria-label="All accounted for" />
                      )}
                      <StatusBadge status={trip.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">School</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Students" value={totals.students} />
          <StatCard label="Using transport" value={totals.studentsUsingTransport} />
          <StatCard label="Routes" value={totals.routes} />
          <StatCard label="Buses" value={totals.buses} />
        </div>
      </section>
    </div>
  );
}

/**
 * The problems, above everything else.
 *
 * Rendered only when there is something to say. Each links to where it is
 * handled, because a warning you cannot act on from where you are reading it
 * is a warning you learn to scroll past.
 */
function ProblemBanners({ safety, fleet }) {
  const banners = [];

  if (safety.openEmergencies > 0) {
    banners.push(
      <Alert
        key="emergency"
        variant="error"
        title={`${safety.openEmergencies} open emergency${safety.openEmergencies === 1 ? '' : ' events'}`}
        action={
          <Link to="/safety" className="text-xs underline">
            Respond
          </Link>
        }
      >
        {safety.emergencies
          .slice(0, 3)
          .map((e) => `${e.fleetNumber ?? 'A bus'} — ${e.type.replace(/_/g, ' ').toLowerCase()}`)
          .join(', ')}
      </Alert>,
    );
  }

  if (safety.reconciliationOverrides > 0) {
    banners.push(
      <Alert
        key="override"
        variant="error"
        title={`${safety.reconciliationOverrides} trip(s) completed with a student unaccounted for`}
        action={
          <Link to="/trips" className="text-xs underline">
            Review
          </Link>
        }
      >
        Each one was overridden by an administrator and the reason is on the trip record.
      </Alert>,
    );
  }

  if (safety.unexplainedDeviations > 0) {
    banners.push(
      <Alert
        key="deviation"
        variant="warning"
        title={`${safety.unexplainedDeviations} bus(es) off route with no reason given`}
        action={
          <Link to="/live" className="text-xs underline">
            Live map
          </Link>
        }
      >
        {safety.deviations
          .slice(0, 3)
          .map((d) => `${d.fleetNumber ?? 'A bus'} (${d.distance} m)`)
          .join(', ')}
      </Alert>,
    );
  }

  if (fleet.notReporting > 0) {
    banners.push(
      <Alert
        key="offline"
        variant="warning"
        title={`${fleet.notReporting} bus(es) not reporting a position`}
        action={
          <Link to="/safety" className="text-xs underline">
            Devices
          </Link>
        }
      >
        A bus with no device is a bus the school cannot see.
      </Alert>,
    );
  }

  if (banners.length === 0) return null;

  return <div className="space-y-3">{banners}</div>;
}

const partOfDay = () => {
  const hour = new Date().getHours();
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
};

export default OperationsDashboard;
