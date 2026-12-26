import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format, formatDistanceToNow, isToday, isYesterday } from 'date-fns';
import clsx from 'clsx';
import { Bell, CheckCheck } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { useLiveNotifications } from '../../hooks/useLiveNotifications.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Tabs,
} from '../../components/ui/index.js';
import { PushOptIn } from '../../components/layout/PushOptIn.jsx';
import { MyAnnouncements } from './MyAnnouncements.jsx';
import {
  notificationIcon,
  CATEGORY_LABEL,
  PRIORITY_CHIP,
  PRIORITY_TONE,
} from './notificationLook.js';

/**
 * The notification centre.
 *
 * One page holding everything a person has been sent, reached from the bell in
 * whichever shell they are in (`SC-24`). It was previously a parent-only
 * screen; every other role held `notification.view` and had nowhere to use it.
 *
 * Two tabs, because they are two different things rather than two views of
 * one. **Updates** is the stream — boardings, delays, alerts — and it expires
 * after ninety days. **From the school** is the announcements, which are kept,
 * and which are where an acknowledgement is given.
 */
const PANEL_ID = 'notifications-panel';
const CATEGORIES = ['TRANSPORT', 'SAFETY', 'SCHOOL', 'ACCOUNT'];

export function NotificationCentrePage() {
  const { can } = usePermission();
  const [params, setParams] = useSearchParams();

  /*
   * A deep link from the bell. `?announcement=ANN-…` lands on the right tab
   * with the right item scrolled to, rather than on a list of twelve.
   */
  const focusAnnouncement = params.get('announcement');

  const canSeeAnnouncements = can(P.ANNOUNCEMENT_VIEW);
  const [tab, setTab] = useState(() =>
    focusAnnouncement && canSeeAnnouncements ? 'announcements' : 'updates',
  );

  const tabs = useMemo(
    () =>
      [
        { value: 'updates', label: 'Updates' },
        canSeeAnnouncements && { value: 'announcements', label: 'From the school' },
      ].filter(Boolean),
    [canSeeAnnouncements],
  );

  const active = tabs.some((t) => t.value === tab) ? tab : 'updates';

  const onTabChange = (value) => {
    setTab(value);
    // Leaving the announcements tab drops the deep link, so a refresh does
    // not drag the reader back to an item they have moved on from.
    if (value !== 'announcements' && focusAnnouncement) {
      params.delete('announcement');
      setParams(params, { replace: true });
    }
  };

  return (
    <div className="space-y-4">
      {/*
        Above the tabs rather than inside Updates. It applies to everything on
        this page, and a control that moves when a tab changes is a control
        people stop trusting they have found.
      */}
      <PushOptIn />

      {tabs.length > 1 && (
        <Tabs
          tabs={tabs}
          value={active}
          onChange={onTabChange}
          label="Notification sections"
          panelId={PANEL_ID}
        />
      )}

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={-1}>
        {active === 'updates' ? (
          <UpdatesTab />
        ) : (
          <MyAnnouncements focus={focusAnnouncement} />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function UpdatesTab() {
  const [category, setCategory] = useState(null);

  const fetchInbox = useCallback(
    () =>
      api
        .get('/notifications', { params: category ? { category, limit: 100 } : { limit: 100 } })
        .then(unwrap),
    [category],
  );

  const { data, loading, error, reload } = useRecord(fetchInbox, category ?? 'all');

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
  const byCategory = data?.byCategory ?? {};
  const unread = Math.max(0, (data?.unread ?? 0) - optimisticallyRead.size);

  const readOne = async (notification) => {
    if (notification.readAt || optimisticallyRead.has(notification.publicId)) return;
    // Marked locally first: the row should not wait on a round trip to dim.
    setOptimisticallyRead((current) => new Set(current).add(notification.publicId));
    await markOne.run(notification.publicId);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={category === null} onClick={() => setCategory(null)}>
          Everything
        </Chip>
        {CATEGORIES.map((value) => (
          <Chip key={value} active={category === value} onClick={() => setCategory(value)}>
            {CATEGORY_LABEL[value]}
            {byCategory[value] > 0 && (
              <span className="ml-1.5 rounded-full bg-status-danger px-1.5 text-[10px] font-bold text-white">
                {byCategory[value]}
              </span>
            )}
          </Chip>
        ))}

        {unread > 0 && (
          <Button
            className="ml-auto"
            size="sm"
            variant="secondary"
            icon={CheckCheck}
            loading={markAll.loading}
            onClick={async () => {
              await markAll.run();
              reload();
            }}
          >
            Mark all read
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Bell}
            title={category ? 'Nothing in this category' : 'Nothing yet'}
            description={
              category
                ? 'Try another filter, or clear it to see everything.'
                : 'Trip and attendance updates appear here, along with anything the school sends you.'
            }
          />
        </Card>
      ) : (
        groupByDay(items).map(([label, group]) => (
          <section key={label} className="space-y-2">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {label}
            </h2>

            <ul className="space-y-2">
              {group.map((notification) => (
                <NotificationRow
                  key={notification.publicId}
                  notification={notification}
                  isRead={
                    Boolean(notification.readAt) || optimisticallyRead.has(notification.publicId)
                  }
                  onRead={() => readOne(notification)}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function NotificationRow({ notification, isRead, onRead }) {
  const Icon = notificationIcon(notification.event);
  const loud = notification.priority === 'CRITICAL' || notification.priority === 'HIGH';

  return (
    <li>
      <button
        type="button"
        onClick={onRead}
        className={clsx(
          'flex w-full gap-3 rounded-card px-4 py-3 text-left ring-1 transition-colors',
          isRead
            ? 'bg-white text-gray-600 ring-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700'
            : 'bg-brand-50/50 ring-brand-200 dark:bg-brand-900/20 dark:ring-brand-800',
        )}
      >
        <span
          className={clsx(
            'mt-0.5 grid size-8 shrink-0 place-items-center rounded-full',
            PRIORITY_CHIP[notification.priority] ?? PRIORITY_CHIP.NORMAL,
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={clsx(
                'text-sm',
                isRead ? 'font-medium' : 'font-semibold text-gray-900 dark:text-gray-100',
              )}
            >
              {notification.title}
            </span>
            {!isRead && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-brand-600"
                aria-label="Unread"
              />
            )}
          </span>

          <span className="mt-0.5 block text-sm text-gray-600 dark:text-gray-300">
            {notification.body}
          </span>

          <span className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-xs text-gray-400 dark:text-gray-500">
              {formatDistanceToNow(new Date(notification.occurredAt), { addSuffix: true })}
            </span>
            {loud && (
              <Badge tone={PRIORITY_TONE[notification.priority]}>
                {notification.priority === 'CRITICAL' ? 'Urgent' : 'Important'}
              </Badge>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function Chip({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'inline-flex h-7 items-center rounded-full px-3 text-xs font-medium transition-colors',
        active
          ? 'bg-brand-600 text-white'
          : 'bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-gray-700',
      )}
    >
      {children}
    </button>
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

export default NotificationCentrePage;
