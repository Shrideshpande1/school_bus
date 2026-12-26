import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { Bell } from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useLiveNotifications } from '../../hooks/useLiveNotifications.js';
import { Spinner } from '../ui/Feedback.jsx';
import { pushPermission, syncPushSubscription } from '../../utils/push.js';
import { getDeviceId } from '../../modules/crew/device.js';
import { notificationIcon, PRIORITY_CHIP } from '../../modules/notifications/notificationLook.js';

/**
 * The notification bell.
 *
 * Every shell gets one — the admin portal, the crew interface and the parent
 * view. Until now the socket pipeline delivered to all of them and exactly one
 * place rendered the result: a tab in the parent shell. A school administrator
 * held `notification.view` and had nowhere to spend it (`PL-26`).
 *
 * The dropdown is a glance, not the inbox: the five most recent, and a link to
 * the page that holds the rest. Opening it does not mark anything read —
 * seeing that something arrived is not the same as having read it, and a badge
 * that clears itself on a stray click is a badge nobody trusts.
 */
export function NotificationBell({ to = '/notifications', align = 'right', buttonClassName }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(false);

  const wrapper = useRef(null);
  const button = useRef(null);

  const { unread, refresh } = useLiveNotifications();

  /** The five most recent, fetched when the panel opens rather than on mount. */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { items: rows } = unwrap(await api.get('/notifications', { params: { limit: 5 } }));
      setItems(rows ?? []);
    } catch {
      // The page behind the bell will show the error properly; a dropdown is
      // the wrong place to explain a failure.
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  /**
   * Re-register this browser's push subscription (`PL-11`).
   *
   * Here rather than on the opt-in card, because the card lives on the
   * notification centre and a parent who turned push on last term may not open
   * that page again for months. The bell is in all three shells and on every
   * authenticated screen, so this is the closest thing the app has to "on
   * start" for somebody who is signed in.
   *
   * It has to run somewhere. Permission, the browser's subscription and the
   * server's row expire independently — the browser can rotate a subscription
   * on its own, and the server deletes a row the moment a push service answers
   * 410 — and nothing notifies the other two. Without a reconcile, push stops
   * silently and looks exactly like a quiet week.
   *
   * Guarded on permission already being granted so it costs nothing for the
   * majority who have never opted in: no request, and above all no prompt. A
   * permission dialog fired on load is the one everybody denies, and a denial
   * is close to permanent.
   */
  useEffect(() => {
    if (pushPermission() !== 'granted') return;
    void syncPushSubscription({ deviceId: getDeviceId() });
  }, []);

  /* Dismissal: a click outside, or Escape. Both return focus to the button. */
  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  /**
   * Opening one.
   *
   * An announcement goes to the announcement, anything else to the inbox. The
   * row is marked read on the way, because here the click *is* the read — it
   * is the whole reason someone presses it.
   */
  const openOne = async (notification) => {
    setOpen(false);

    if (!notification.readAt) {
      api.post(`/notifications/${notification.publicId}/read`, {}).then(refresh).catch(() => {});
    }

    const announcement = notification.subject?.announcementPublicId;
    navigate(announcement ? `${to}?announcement=${announcement}` : to);
  };

  return (
    <div ref={wrapper} className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
        className={clsx(
          'relative inline-flex size-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-brand-600',
          /*
           * On the rail the caller passes the shell tokens instead. The
           * default below is written for a page surface and goes all but
           * invisible on the rail, which is the sort of thing a hard-coded
           * grey does the moment a surface starts following the theme.
           */
          buttonClassName ??
            'text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200',
        )}
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 && (
          <span
            className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-status-danger px-1 text-[10px] font-bold leading-4 text-white"
            aria-hidden="true"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={clsx(
            'absolute top-full z-40 mt-1 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-card bg-white shadow-lg ring-1 ring-gray-200 dark:bg-gray-800 dark:ring-gray-700',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2 dark:border-gray-700">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Notifications
            </p>
            {unread > 0 && (
              <span className="text-xs text-gray-500 dark:text-gray-400">{unread} unread</span>
            )}
          </div>

          {loading && items === null ? (
            <div className="grid place-items-center py-8">
              <Spinner />
            </div>
          ) : items?.length ? (
            <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-700">
              {items.map((notification) => {
                const Icon = notificationIcon(notification.event);
                const isRead = Boolean(notification.readAt);

                return (
                  <li key={notification.publicId}>
                    <button
                      type="button"
                      onClick={() => openOne(notification)}
                      className={clsx(
                        'flex w-full gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/50',
                        !isRead && 'bg-brand-50/60 dark:bg-brand-900/20',
                      )}
                    >
                      <span
                        className={clsx(
                          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-full',
                          PRIORITY_CHIP[notification.priority] ?? PRIORITY_CHIP.NORMAL,
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>

                      <span className="min-w-0 flex-1">
                        <span
                          className={clsx(
                            'block truncate text-sm',
                            isRead
                              ? 'text-gray-600 dark:text-gray-300'
                              : 'font-semibold text-gray-900 dark:text-gray-100',
                          )}
                        >
                          {notification.title}
                        </span>
                        <span className="mt-0.5 line-clamp-2 block text-xs text-gray-500 dark:text-gray-400">
                          {notification.body}
                        </span>
                        <span className="mt-1 block text-[11px] text-gray-400 dark:text-gray-500">
                          {formatDistanceToNow(new Date(notification.occurredAt), {
                            addSuffix: true,
                          })}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-3 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
              Nothing yet.
            </p>
          )}

          <Link
            to={to}
            onClick={() => setOpen(false)}
            className="block border-t border-gray-200 px-3 py-2 text-center text-xs font-medium text-brand-600 hover:bg-gray-50 dark:border-gray-700 dark:text-brand-400 dark:hover:bg-gray-700/50"
          >
            See everything
          </Link>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
