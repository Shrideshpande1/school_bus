import { NavLink, Outlet } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import clsx from 'clsx';
import { Bell, Bus, LogOut, User as UserIcon, Users } from 'lucide-react';

import { useAuth } from '../hooks/useAuth.js';
import { useLiveNotifications } from '../hooks/useLiveNotifications.js';
import { logout } from '../store/authSlice.js';
import { IconButton } from '../components/ui/index.js';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';

/**
 * Parent shell.
 *
 * Mobile-first: most parents open this on a phone, twice a day, to answer one
 * question — where is my child. Bottom navigation on small screens, a top bar
 * on larger ones.
 */
const TABS = [
  { to: '/family', end: true, label: 'Children', icon: Users },
  { to: '/family/track', label: 'Live bus', icon: Bus },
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

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">Skip to content</a>

      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-gray-200 bg-white px-4 dark:border-gray-700 dark:bg-gray-800">
        <Bus className="size-5 shrink-0 text-brand-700" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
            {user?.school?.name ?? 'School transport'}
          </p>
        </div>
        <ThemeToggle />
        <IconButton icon={LogOut} label="Sign out" onClick={() => dispatch(logout())} />
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-4 sm:pb-8">
        <Outlet />
      </main>

      <nav
        aria-label="Sections"
 className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white dark:bg-gray-800 pb-[env(safe-area-inset-bottom)] sm:hidden dark:border-gray-700"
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
