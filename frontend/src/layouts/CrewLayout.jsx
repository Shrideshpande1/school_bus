import { NavLink, Outlet } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import clsx from 'clsx';
import { Bus, ClipboardList, LogOut, Siren, Users } from 'lucide-react';

import { useAuth, usePermission } from '../hooks/useAuth.js';
import { logout } from '../store/authSlice.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { roleLabel } from '../constants/roles.js';
import { IconButton } from '../components/ui/index.js';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';

/**
 * Crew shell — driver and caretaker.
 *
 * Built to a different standard from the desk portals, because it is used
 * one-handed on a moving bus:
 *
 *   - Bottom navigation, within thumb reach, not a sidebar.
 *   - Large targets throughout; `Button size="crew"` is 56px.
 *   - Few destinations, so nothing needs hunting for.
 *   - The emergency action is always one tap away and never scrolls off.
 *
 * `CLAUDE.md`: driver/caretaker UI must minimize interaction while the vehicle
 * is moving.
 */
const TABS = [
  { to: '/crew', end: true, label: 'Trip', icon: Bus },
  { to: '/crew/manifest', label: 'Students', icon: Users, permissions: [PERMISSIONS.MANIFEST_VIEW] },
  { to: '/crew/checklist', label: 'Checks', icon: ClipboardList, permissions: [PERMISSIONS.CHECKLIST_SUBMIT] },
];

export function CrewLayout() {
  const dispatch = useDispatch();
  const { user } = useAuth();
  const { canAny } = usePermission();

  const tabs = TABS.filter((t) => !t.permissions || canAny(...t.permissions));

  return (
    <div className="crew-scale flex min-h-screen flex-col bg-[#f5f5f5] dark:bg-gray-900">
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-gray-200 bg-white px-4 dark:border-gray-700 dark:bg-gray-800">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{user?.fullName}</p>
          <p className="truncate text-xs text-gray-500 dark:text-gray-400">{roleLabel(user?.role)}</p>
        </div>

        {/*
         * Always visible, never behind a menu. In an emergency nobody should
         * have to remember where the button lives.
         */}
        <NavLink
          to="/crew/emergency"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-status-danger px-3 text-sm font-bold uppercase tracking-wide text-white shadow-sm"
        >
          <Siren className="size-4" aria-hidden="true" />
          SOS
        </NavLink>

        <ThemeToggle />
        <IconButton icon={LogOut} label="Sign out" onClick={() => dispatch(logout())} />
      </header>

      {/* Padded for the fixed bottom bar plus the home indicator. */}
      <main id="main" className="flex-1 px-4 pb-28 pt-4">
        <Outlet />
      </main>

      <nav
        aria-label="Crew sections"
 className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white dark:bg-gray-800 pb-[env(safe-area-inset-bottom)] dark:border-gray-700"
      >
        <ul className="mx-auto flex max-w-lg">
          {tabs.map((tab) => (
            <li key={tab.to} className="flex-1">
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  clsx(
                    // 64px tall: comfortably tappable without looking.
                    'flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors',
                    isActive ? 'text-brand-600 dark:text-brand-400' : 'text-gray-500 dark:text-gray-400',
                  )
                }
              >
                <tab.icon className="size-6" aria-hidden="true" />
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

export default CrewLayout;
