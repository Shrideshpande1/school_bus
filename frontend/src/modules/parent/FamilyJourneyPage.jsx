import { useCallback, useState } from 'react';
import { format, isSameDay } from 'date-fns';
import clsx from 'clsx';
import { Bus as BusIcon, Clock, MapPin, School, UserCheck, UserMinus, UserX } from 'lucide-react';

import { family } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
} from '../../components/ui/index.js';

/**
 * One child's journey: the route they take, and where they have actually been
 * (`PA-05`, `PA-06`).
 *
 * Both halves were reachable and neither was reached. A parent has held
 * `route.view`, `stop.view` and `child.transport.view` since M3, and
 * `GET /routes/:id/stops` and `GET /students/:id/attendance` both answered
 * them — but nothing in the parent shell called either, so the only thing a
 * guardian could see was today's live position. "Which stops does this bus
 * make?" and "did she get on yesterday?" had no screen at all.
 *
 * The two belong together rather than on separate pages, because they are the
 * same question at two tenses. The route is the plan; the history is what
 * happened. Putting them side by side is what lets a parent notice that the
 * bus has stopped calling at the stop it is supposed to.
 *
 * ## The child picker
 *
 * A family with one child should never see it, and a family with three must.
 * It is the only identifier this screen takes, and the server checks it:
 * `requireOwnChild` refuses a student who is not linked to this account and
 * records the attempt as a relationship denial. That guard was **missing**
 * from the history endpoint until this screen was built — see `B-39`.
 */
export function FamilyJourneyPage() {
  const [childId, setChildId] = useState('');

  const fetchChildren = useCallback(() => family.children(), []);
  const { data: children, loading, error, reload } = useRecord(fetchChildren, 'me');

  if (loading) return <LoadingState label="Loading your children…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!children?.length) {
    return (
      <EmptyState
        icon={School}
        title="No children linked yet"
        description="Your school has not linked any children to this account. Contact the school office and they can add them."
      />
    );
  }

  const selected = children.find((c) => String(c._id) === childId) ?? children[0];

  return (
    <div className="space-y-4">
      {children.length > 1 && (
        <Select
          label="Child"
          value={String(selected._id)}
          onChange={(e) => setChildId(e.target.value)}
          options={children.map((c) => ({
            value: String(c._id),
            label: `${c.firstName} ${c.lastName}`,
          }))}
        />
      )}

      <RouteCard child={selected} />
      <HistoryCard child={selected} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * `PA-05`. The stops on this child's route, in order, with theirs marked.
 *
 * A temporary assignment comes first out of `effectiveAssignmentsFor` — a
 * replacement bus after a breakdown — so the route shown is the one the child
 * is actually on today, not the one on their permanent record.
 */
function RouteCard({ child }) {
  const assignment = child.assignments?.[0];
  const routeId = assignment?.routeId?._id ?? assignment?.routeId;

  const fetchStops = useCallback(
    () => (routeId ? family.routeStops(routeId) : Promise.resolve([])),
    [routeId],
  );
  const { data: stops, loading, error, reload } = useRecord(fetchStops, routeId ?? 'none');

  if (!assignment) {
    return (
      <Card>
        <EmptyState
          icon={BusIcon}
          title="No bus assigned yet"
          description="The school office arranges this. Once a bus and a stop are set, the route appears here."
        />
      </Card>
    );
  }

  const isTemporary = assignment.kind === 'TEMPORARY';
  const myPickup = String(assignment.pickupStopId?._id ?? assignment.pickupStopId ?? '');
  const myDrop = String(assignment.dropStopId?._id ?? assignment.dropStopId ?? '');

  return (
    <Card>
      <CardHeader
        title={assignment.routeId?.name ?? 'The route'}
        description={assignment.busId?.fleetNumber ?? 'Assigned bus'}
        action={isTemporary ? <Badge tone="warn">Replacement bus</Badge> : undefined}
      />

      <CardBody className="p-0">
        {loading && <LoadingState label="Loading the stops…" />}
        {error && <ErrorState error={error} onRetry={reload} />}

        {!loading && !error && (
          <ol className="divide-y divide-gray-100 dark:divide-gray-700">
            {(stops ?? []).map((stop) => {
              const mine =
                String(stop._id) === myPickup || String(stop._id) === myDrop;

              return (
                <li
                  key={stop._id}
                  className={clsx(
                    'flex items-center gap-3 px-4 py-3',
                    mine && 'bg-brand-50 dark:bg-brand-900/30',
                  )}
                >
                  <span
                    className={clsx(
                      'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                      mine
                        ? 'bg-brand-600 text-white'
                        : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
                    )}
                  >
                    {stop.sequence}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-gray-900 dark:text-gray-100">
                      {stop.name}
                      {mine && (
                        <span className="ml-2 text-xs font-normal text-brand-700 dark:text-brand-300">
                          your stop
                        </span>
                      )}
                    </p>
                    {stop.landmark && (
                      <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                        {stop.landmark}
                      </p>
                    )}
                  </div>

                  {/*
                    The timetable as it is printed and handed to parents. It is
                    a planned time, not a promise, and it is the number a
                    parent actually came here for.
                  */}
                  {(stop.morningArrivalTime || stop.afternoonArrivalTime) && (
                    <span className="shrink-0 text-sm tabular-nums text-gray-500 dark:text-gray-400">
                      {stop.morningArrivalTime ?? stop.afternoonArrivalTime}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

const EVENT_META = {
  BOARDED: { label: 'Got on', icon: UserCheck, tone: 'text-status-ok' },
  OFFBOARDED: { label: 'Got off', icon: UserMinus, tone: 'text-gray-500 dark:text-gray-400' },
  ABSENT: { label: 'Marked absent', icon: UserX, tone: 'text-status-warn' },
};

/**
 * `PA-06`. What actually happened, newest first.
 *
 * Grouped by day rather than listed flat, because a parent reads this as
 * "yesterday" and "the day before" and not as a stream. A day with a boarding
 * and no matching offboarding is left visible as exactly that rather than
 * being smoothed into a summary — the gap is the thing worth noticing.
 */
function HistoryCard({ child }) {
  const fetchHistory = useCallback(() => family.history(child._id), [child._id]);
  const { data: events, loading, error, reload } = useRecord(fetchHistory, String(child._id));

  if (loading) return <LoadingState label="Loading the travel history…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!events?.length) {
    return (
      <Card>
        <EmptyState
          icon={Clock}
          title="No journeys recorded yet"
          description="Boarding and drop-off appear here as the caretaker marks them on the bus."
        />
      </Card>
    );
  }

  /* Newest first, which is the order the server returns. */
  const days = [];
  for (const event of events) {
    const when = new Date(event.occurredAt);
    const last = days[days.length - 1];

    if (last && isSameDay(last.date, when)) last.events.push(event);
    else days.push({ date: when, events: [event] });
  }

  return (
    <Card>
      <CardHeader title="Travel history" description="As recorded on the bus" />

      <CardBody className="space-y-4">
        {days.map((day) => (
          <div key={day.date.toISOString()}>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {format(day.date, 'EEEE d MMMM')}
            </p>

            <ul className="space-y-1.5">
              {day.events.map((event) => {
                const meta = EVENT_META[event.type] ?? {
                  label: event.type,
                  icon: Clock,
                  tone: 'text-gray-500',
                };
                const Icon = meta.icon;

                return (
                  <li key={event._id} className="flex items-center gap-2.5 text-sm">
                    <Icon className={clsx('size-4 shrink-0', meta.tone)} aria-hidden="true" />

                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {meta.label}
                    </span>

                    {event.stopId?.name && (
                      <span className="flex min-w-0 items-center gap-1 text-gray-600 dark:text-gray-300">
                        <MapPin className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{event.stopId.name}</span>
                      </span>
                    )}

                    {event.busId?.fleetNumber && (
                      <span className="hidden text-gray-500 dark:text-gray-400 sm:inline">
                        {event.busId.fleetNumber}
                      </span>
                    )}

                    <span className="ml-auto shrink-0 tabular-nums text-gray-500 dark:text-gray-400">
                      {format(new Date(event.occurredAt), 'HH:mm')}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

export default FamilyJourneyPage;
