import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Bus, LogOut, Menu, X } from 'lucide-react';

import { useAuth, usePermission } from '../hooks/useAuth.js';
import { logout, selectTenant } from '../store/authSlice.js';
import { toggleSidebar, selectSidebarOpen } from '../store/uiSlice.js';
import { roleLabel } from '../constants/roles.js';
import { IconButton } from '../components/ui/index.js';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { NotificationBell } from '../components/layout/NotificationBell.jsx';
import { SubscriptionBanner } from '../components/layout/SubscriptionBanner.jsx';
import { SideNav } from '../components/layout/SideNav.jsx';
import { SchoolSwitcher } from '../modules/platform/SchoolSwitcher.jsx';
import { PERMISSIONS as P } from '../constants/permissions.js';

/**
 * Shell for the desk-based portals: school admin, transport manager, contractor,
 * teacher and the system admin.
 *
 * The navigation runs **down the left**, grouped, with each group a dropdown
 * that opens and closes.
 *
 * It ran across the top until this change, on the argument that a transport
 * desk is about the content — a fleet table is wide, a live map wants every
 * pixel — and that a rail spends a seventh of the screen on links somebody
 * learns in a day. That argument held while there were a handful of links. It
 * stopped holding at seventeen: the row had to scroll sideways behind two
 * chevrons, which meant the navigation was both taking the width *and* hiding
 * itself, and the groups the route table declares were flattened away on the
 * one screen size that had room to show them.
 *
 * A rail restores the grouping, costs a fixed 256px rather than a scroll, and
 * leaves `max-w-[1400px]` of content beside it on the 1360px screens these
 * portals are used on.
 *
 * Below `lg` the same rail is the drawer it always was.
 */
export function AppLayout({ navigation = [], title }) {
  const dispatch = useDispatch();
  const location = useLocation();
  const drawerOpen = useSelector(selectSidebarOpen);
  const { user } = useAuth();
  const { can, canAny } = usePermission();
  const tenant = useSelector(selectTenant);

  // Only a system admin can be signed in with no school of their own.
  const isOperator = can(P.CROSS_TENANT_ACCESS);
  const hasTenant = Boolean(tenant?.schoolId);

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
          (!item.roles || item.roles.includes(user?.role)) &&
          /*
           * `notRoles` is the other direction, and it exists for a different
           * reason. `roles` is for a screen built *for* one role; this is for
           * a screen a role has the permission to open and no reason to —
           * a haulage firm holds `contractor.view` because it reads its own
           * record, and a "Contractors" directory containing exactly one row,
           * itself, is the clearest symptom of a portal that is really the
           * admin shell with the rows filtered out (`CO-06`).
           */
          (!item.notRoles || !item.notRoles.includes(user?.role)),
      ),
    }))
    .filter((section) => section.items.length > 0);

  const close = () => dispatch(toggleSidebar(false));

  /*
   * The signed-in account, under the rule at the foot of the rail.
   *
   * `withSignOut` is false in the drawer. The drawer only exists below `lg`,
   * where the header already carries Sign out, and two of them would be two
   * entries in the accessibility tree for one action — a screen reader would
   * hear the way out of the product twice and have no way to tell which is
   * which. Exactly one is rendered at any width, drawer open or shut.
   */
  const account = (withSignOut) => (
    <div className="flex items-center gap-1 px-2 py-2">
      <NavLink
        to="/profile"
        onClick={close}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1.5 hover:bg-white/10"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
          {(user?.firstName?.[0] ?? '?').toUpperCase()}
        </span>
        <span className="min-w-0 text-left">
          <span className="block truncate text-xs font-medium text-white">{user?.fullName}</span>
          <span className="block truncate text-[11px] text-shell-muted">
            {roleLabel(user?.role)}
          </span>
        </span>
      </NavLink>
      {withSignOut && (
        <IconButton
          icon={LogOut}
          label="Sign out"
          variant="shell"
          size="sm"
          onClick={() => dispatch(logout())}
        />
      )}
    </div>
  );

  const rail = ({ withSignOut = true, ...props } = {}) => (
    <SideNav
      sections={visible}
      title={title ?? 'Transport'}
      /* The switcher needs the width a rail has and a header row does not. */
      headerExtra={isOperator ? <SchoolSwitcher /> : null}
      footer={account(withSignOut)}
      {...props}
    />
  );

  return (
    <div className="min-h-screen bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* The rail, from `lg` up. */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-shell-line lg:block">
        {rail()}
      </aside>

      {/* Below `lg`, the same rail as a drawer. */}
      {drawerOpen && (
        <>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={close}
            className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          />
          <div className="fixed inset-y-0 left-0 z-50 w-64 lg:hidden">
            {rail({
              withSignOut: false,
              onNavigate: close,
              headerAction: (
                <IconButton
                  icon={X}
                  label="Close navigation"
                  variant="shell"
                  size="sm"
                  onClick={close}
                />
              ),
            })}
          </div>
        </>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
          <div className="mx-auto flex h-12 max-w-[1400px] items-center gap-2 px-3">
            <IconButton
              icon={Menu}
              label="Open navigation"
              size="sm"
              className="lg:hidden"
              onClick={() => dispatch(toggleSidebar(true))}
            />

            {/* The mark lives in the rail; a narrow screen has no rail. */}
            <NavLink to="/" className="flex shrink-0 items-center gap-2 lg:hidden">
              <Bus className="size-5 text-brand-500" aria-hidden="true" />
              <span className="hidden text-sm font-semibold text-gray-900 sm:block dark:text-gray-100">
                {title ?? 'Transport'}
              </span>
            </NavLink>

            {/*
              Whose data is on screen. An operator switches school from the
              rail; everybody else is reminded which school they are in.
            */}
            {!isOperator && user?.school?.name && (
              <p className="hidden min-w-0 truncate text-sm font-medium text-gray-700 lg:block dark:text-gray-200">
                {user.school.name}
              </p>
            )}

            <div className="ml-auto flex shrink-0 items-center gap-1">
              <NotificationBell />
              <ThemeToggle />
              {/*
                The way out of the product sits at the foot of the rail. A
                screen with no rail keeps it here rather than behind the
                drawer, so signing out never costs two taps. Exactly one of
                the two is rendered at any width.
              */}
              <IconButton
                icon={LogOut}
                label="Sign out"
                size="sm"
                className="lg:hidden"
                onClick={() => dispatch(logout())}
              />
            </div>
          </div>
        </header>

        {/*
          Shown above everything, because the alternative is finding out from a
          refused save. Renders nothing in the ordinary case (`SA-26`).
        */}
        <SubscriptionBanner />

        <main id="main" className="mx-auto max-w-[1400px] px-3 py-3">
          <Outlet />
        </main>
      </div>

      <ToastRegion />
    </div>
  );
}

export default AppLayout;
