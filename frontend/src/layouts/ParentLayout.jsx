import { NavLink, Outlet } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import clsx from 'clsx';
import {
  Bell,
  Bus,
  CalendarDays,
  FolderOpen,
  LogOut,
  MessagesSquare,
  Route,
  User as UserIcon,
  Users,
} from 'lucide-react';

import { useAuth } from '../hooks/useAuth.js';
import { useLiveNotifications } from '../hooks/useLiveNotifications.js';
import { logout } from '../store/authSlice.js';
import { IconButton } from '../components/ui/index.js';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { NotificationBell } from '../components/layout/NotificationBell.jsx';
import { ManualLink } from '../components/layout/ManualLink.jsx';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';
import { SideNav } from '../components/layout/SideNav.jsx';

/**
 * Parent shell.
 *
 * Mobile-first: most parents open this on a phone, twice a day, to answer one
 * question — where is my child. **Bottom navigation stays** below `lg`, within
 * thumb reach, because that is the device this portal is for.
 *
 * From `lg` up it is the same left rail the desk portals use, replacing the
 * row of eight links that used to run across the header. Eight is more than a
 * header row carries well beside a school's name, and a parent on a laptop
 * should not be reading a different product from the one the office uses.
 *
 * The list is flat — one unlabelled section — because eight destinations do
 * not need grouping and a dropdown over a list this short only hides it.
 */
const TABS = [
  { to: '/family', end: true, label: 'Children', icon: Users },
  { to: '/family/track', label: 'Live bus', icon: Bus },
  // Beside the live bus deliberately: today, the plan, and what happened.
  { to: '/family/journey', label: 'Journey', icon: Route },
  { to: '/family/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/family/queries', label: 'Queries', icon: MessagesSquare },
  { to: '/family/files', label: 'Files', icon: FolderOpen },
  { to: '/family/notifications', label: 'Updates', icon: Bell },
  { to: '/family/account', label: 'Account', icon: UserIcon },
];

export function ParentLayout() {
  const dispatch = useDispatch();
  const { user } = useAuth();

  /*
   * The badge lives on the layout rather than the Updates screen, so a parent
   * on the tracking map still sees that something arrived. That is the whole
   * point of a badge.
   */
  const { unread } = useLiveNotifications();

  const sections = [
    {
      key: 'family',
      items: TABS.map((tab) =>
        tab.to === '/family/notifications' ? { ...tab, badge: unread } : tab,
      ),
    },
  ];

  const account = (
    <div className="flex items-center gap-1 px-2 py-2">
      <NavLink
        to="/family/account"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1.5 hover:bg-shell-hover"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
          {(user?.firstName?.[0] ?? '?').toUpperCase()}
        </span>
        <span className="min-w-0 text-left">
          <span className="block truncate text-xs font-medium text-shell-fg">{user?.fullName}</span>
          <span className="block truncate text-[11px] text-shell-muted">Parent</span>
        </span>
      </NavLink>
      <IconButton
        icon={LogOut}
        label="Sign out"
        variant="shell"
        size="sm"
        onClick={() => dispatch(logout())}
      />
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">Skip to content</a>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-shell-line lg:block">
        <SideNav
          sections={sections}
          title={user?.school?.name ?? 'School transport'}
          footer={account}
        />
      </aside>

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-gray-200 bg-white px-4 dark:border-gray-700 dark:bg-gray-800">
          {/* The school's name heads the rail; a screen with no rail keeps it here. */}
          <Bus className="size-5 shrink-0 text-brand-700 lg:hidden" aria-hidden="true" />
          <div className="min-w-0 shrink lg:hidden">
            <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
              {user?.school?.name ?? 'School transport'}
            </p>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <NotificationBell to="/family/notifications" />
            <ManualLink to="/family/manual" />
            <ThemeToggle />
            {/* Exactly one Sign out is rendered: this one, or the rail's. */}
            <IconButton
              icon={LogOut}
              label="Sign out"
              className="lg:hidden"
              onClick={() => dispatch(logout())}
            />
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-4 lg:pb-8">
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden dark:border-gray-700 dark:bg-gray-800"
      >
        <ul className="flex">
          {TABS.map((tab) => (
            <li key={tab.to} className="flex-1">
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  clsx(
                    'flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium',
                    isActive ? 'text-brand-600 dark:text-brand-400' : 'text-gray-500 dark:text-gray-400',
                  )
                }
              >
                <span className="relative">
                  <tab.icon className="size-5" aria-hidden="true" />
                  {tab.to === '/family/notifications' && unread > 0 && (
                    <span
                      className="absolute -right-2 -top-1 min-w-4 rounded-full bg-status-danger px-1 text-[10px] font-semibold leading-4 text-white tabular-nums"
                      aria-label={`${unread} unread`}
                    >
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </span>
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <ToastRegion />
    </div>
  );
}

export default ParentLayout;
