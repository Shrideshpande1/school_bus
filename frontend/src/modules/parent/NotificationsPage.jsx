import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow, format, isToday, isYesterday } from 'date-fns';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Bus as BusIcon,
  CheckCheck,
  LogIn,
  LogOut,
  Siren,
  UserX,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { useLiveNotifications } from '../../hooks/useLiveNotifications.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * Updates — the notification inbox.
 *
 * Shared by parents and staff; the content differs because the fan-out already
 * decided who gets what, not because this screen filters anything.
 *
 * Grouped by day rather than paginated. A parent opens this to answer "did my
 * child get on this morning", and that question is answered by the top of a
 * short list, not by page two.
 */
const ICONS = {
  STUDENT_BOARDED: LogIn,
  STUDENT_OFFBOARDED: LogOut,
  STUDENT_ABSENT: UserX,
  BUS_APPROACHING_STOP: BusIcon,
  TRIP_STARTED: BusIcon,
  TRIP_COMPLETED: BusIcon,
  TRIP_DELAYED: AlertTriangle,
  ROUTE_DEVIATION: AlertTriangle,
  BUS_BREAKDOWN: AlertTriangle,
  REPLACEMENT_BUS: BusIcon,
  EMERGENCY_RAISED: Siren,
  RECONCILIATION_ALERT: Siren,
  GPS_SIGNAL_LOST: BellOff,
  ANNOUNCEMENT: Bell,
};

const PRIORITY_TONE = { LOW: 'idle', NORMAL: 'info', HIGH: 'warn', CRITICAL: 'danger' };

export function NotificationsPage() {
  const fetchInbox = useCallback(() => api.get('/notifications').then(unwrap), []);
  const { data, loading, error, reload } = useRecord(fetchInbox, 'inbox');

  const markAll = useMutation(() => api.post('/notifications/read-all', {}));
  const markOne = useMutation((id) => api.post(`/notifications/${id}/read`, {}));

  /** A new notification arriving over the socket refreshes the list in place. */
  useLiveNotifications({ onNotification: reload });

  const [optimisticallyRead, setOptimisticallyRead] = useState(new Set());

  useEffect(() => {
    setOptimisticallyRead(new Set());
  }, [data]);

  if (loading) return <LoadingState label="Loading updates…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data?.items ?? [];
  const unread = Math.max(0, (data?.unread ?? 0) - optimisticallyRead.size);

  if (items.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="Updates" />
        <Card>
          <EmptyState
            icon={Bell}
            title="Nothing yet"
            description="Boarding and drop-off confirmations appear here, along with anything the school needs to tell you."
          />
        </Card>
      </div>
    );
  }

  const groups = groupByDay(items);

  const readOne = async (notification) => {
    if (notification.readAt || optimisticallyRead.has(notification.publicId)) return;

    // Marked locally first: the row should not wait on a round trip to dim.
    setOptimisticallyRead((current) => new Set(current).add(notification.publicId));
    await markOne.run(notification.publicId);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Updates"
        description={unread > 0 ? `${unread} unread` : 'All caught up'}
        action={
          unread > 0 && (
            <Button
              variant="secondary"
              size="sm"
              icon={CheckCheck}
              loading={markAll.loading}
              onClick={async () => {
                await markAll.run();
                reload();
              }}
            >
              Mark all read
            </Button>
          )
        }
      />

      {groups.map(([label, group]) => (
        <section key={label} className="space-y-2">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {label}
          </h2>

          <ul className="space-y-2">
            {group.map((notification) => {
              const Icon = ICONS[notification.event] ?? Bell;
              const isRead = Boolean(notification.readAt) || optimisticallyRead.has(notification.publicId);

              return (
                <li key={notification.publicId}>
                  <button
                    type="button"
                    onClick={() => readOne(notification)}
                    className={`flex w-full gap-3 rounded-card px-4 py-3 text-left ring-1 transition-colors ${
                      isRead
                        ? 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 ring-gray-200 dark:ring-gray-700'
                        : 'bg-brand-50/50 ring-brand-200'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full ${
                        notification.priority === 'CRITICAL'
                          ? 'bg-status-danger-bg text-status-danger'
                          : notification.priority === 'HIGH'
                            ? 'bg-status-warn-bg text-status-warn'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                      }`}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <p className={`text-sm ${isRead ? 'font-medium' : 'font-semibold text-gray-900 dark:text-gray-100'}`}>
                          {notification.title}
                        </p>
                        {!isRead && (
                          <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />
                        )}
                      </div>

                      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">{notification.body}</p>

                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-gray-400 dark:text-gray-500">
                          {formatDistanceToNow(new Date(notification.occurredAt), { addSuffix: true })}
                        </span>
                        {(notification.priority === 'CRITICAL' || notification.priority === 'HIGH') && (
                          <Badge tone={PRIORITY_TONE[notification.priority]}>
                            {notification.priority === 'CRITICAL' ? 'Urgent' : 'Important'}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Today, Yesterday, then the date. How a person thinks about a list like this. */
function groupByDay(items) {
  const groups = new Map();

  for (const item of items) {
    const date = new Date(item.occurredAt);
    const label = isToday(date)
      ? 'Today'
      : isYesterday(date)
        ? 'Yesterday'
        : format(date, 'd MMMM yyyy');

    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }

  return [...groups.entries()];
}

export default NotificationsPage;
