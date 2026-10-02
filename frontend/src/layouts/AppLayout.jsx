import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import clsx from 'clsx';
import { Menu, X, LogOut, User as UserIcon, Bus } from 'lucide-react';

import { useAuth, usePermission } from '../hooks/useAuth.js';
import { logout, selectTenant } from '../store/authSlice.js';
import { toggleSidebar, selectSidebarOpen } from '../store/uiSlice.js';
import { roleLabel } from '../constants/roles.js';
import { IconButton } from '../components/ui/index.js';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { SchoolSwitcher } from '../modules/platform/SchoolSwitcher.jsx';
import { PERMISSIONS as P } from '../constants/permissions.js';

/**
 * Shell for the desk-based portals: school admin, transport manager, contractor,
 * teacher and the system admin.
 *
 * Navigation items declare the permission they need and are filtered through
 * `usePermission`, so a contractor and a school admin get different menus from
 * one definition. This is presentation only — the server checks the same
 * permission on every request.
 */
export function AppLayout({ navigation = [], title }) {
  const dispatch = useDispatch();
  const location = useLocation();
  const sidebarOpen = useSelector(selectSidebarOpen);
  const { user } = useAuth();
  const { can, canAny } = usePermission();
  const tenant = useSelector(selectTenant);

  // Only a system admin can be signed in with no school of their own.
  const isOperator = can(P.CROSS_TENANT_ACCESS);
  const hasTenant = Boolean(tenant?.schoolId);

  // Close the mobile drawer on navigation, or it covers the page just opened.
  useEffect(() => {
    dispatch(toggleSidebar(false));
  }, [location.pathname, dispatch]);

  const visible = navigation
    .filter((section) => !section.tenantScoped || hasTenant)
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          (!item.permissions || canAny(...item.permissions)) &&
          // `roles` narrows an item to the role it was built for — see the
          // comment on "My classes" in router/index.jsx.
          (!item.roles || item.roles.includes(user?.role)),
      ),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <div className="min-h-screen bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* Mobile drawer backdrop */}
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => dispatch(toggleSidebar(false))}
          className="fixed inset-0 z-30 bg-gray-900/40 lg:hidden"
        />
      )}

      <aside
        className={clsx(
          // "Classic Dark" from the reference's sidebar options. The shell is
          // dark in both themes so it reads as chrome rather than content, and
          // the page stays the thing you look at.
          'fixed inset-y-0 left-0 z-40 w-64 border-r border-shell-line bg-shell transition-transform lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 items-center justify-between gap-2 border-b border-shell-line px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Bus className="size-5 shrink-0 text-brand-400" aria-hidden="true" />
            <span className="truncate font-semibold text-white">{title ?? 'Transport'}</span>
          </div>
          <IconButton
            icon={X}
            label="Close navigation"
            size="sm"
            className="lg:hidden"
            onClick={() => dispatch(toggleSidebar(false))}
          />
        </div>

        <nav aria-label="Main" className="h-[calc(100vh-3.5rem)] overflow-y-auto px-3 py-4">
          {visible.map((section) => (
            <div key={section.label} className="mb-5">
              <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-shell-muted">
                {section.label}
              </p>
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) =>
                        clsx(
                          'flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm transition-colors',
                          isActive
                            ? 'bg-white/95 font-medium text-brand-700'
                            : 'text-gray-300 hover:bg-white/10 hover:text-white',
                        )
                      }
                    >
                      {item.icon && <item.icon className="size-4 shrink-0" aria-hidden="true" />}
                      <span className="truncate">{item.label}</span>
                      {item.badge != null && item.badge > 0 && (
                        <span className="ml-auto rounded-sm bg-status-danger px-1.5 text-xs font-medium text-white tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-700 dark:bg-gray-800/90">
          <IconButton
            icon={Menu}
            label="Open navigation"
            className="lg:hidden"
            onClick={() => dispatch(toggleSidebar(true))}
          />

          <div className="min-w-0 flex-1">
            {isOperator ? (
              <SchoolSwitcher />
            ) : (
              user?.school?.name && (
                <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{user.school.name}</p>
              )
            )}
          </div>

          <div className="flex items-center gap-1">
            <NavLink
              to="/profile"
              className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
            >
              <UserIcon className="size-4 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <span className="hidden min-w-0 text-left sm:block">
                <span className="block truncate font-medium text-gray-900 dark:text-gray-100">
                  {user?.fullName}
                </span>
                <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                  {roleLabel(user?.role)}
                </span>
              </span>
            </NavLink>
            <ThemeToggle />
            <IconButton icon={LogOut} label="Sign out" onClick={() => dispatch(logout())} />
          </div>
        </header>

        <main id="main" className="mx-auto max-w-[1400px] px-4 py-4">
          <Outlet />
        </main>
      </div>

      <ToastRegion />
    </div>
  );
}

export default AppLayout;
