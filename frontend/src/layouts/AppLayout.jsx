import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { useDispatch, useSelector } from 'react-redux';
import { Bus, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';

import { useAuth, usePermission } from '../hooks/useAuth.js';
import { logout, selectTenant } from '../store/authSlice.js';
import {
  toggleSidebar,
  toggleSidebarCollapsed,
  selectSidebarOpen,
  selectSidebarCollapsed,
} from '../store/uiSlice.js';
import { roleLabel } from '../constants/roles.js';
import { IconButton } from '../components/ui/index.js';
import { ToastRegion } from '../components/layout/ToastRegion.jsx';
import { ThemeToggle } from '../components/layout/ThemeToggle.jsx';
import { NotificationBell } from '../components/layout/NotificationBell.jsx';
import { ManualLink } from '../components/layout/ManualLink.jsx';
import { SubscriptionBanner } from '../components/layout/SubscriptionBanner.jsx';
import { SideNav } from '../components/layout/SideNav.jsx';
import { SchoolSwitcher } from '../modules/platform/SchoolSwitcher.jsx';
import { AskBar, AskProvider } from '../modules/assistant/AskBar.jsx';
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
 *
 * **There is no header on a wide screen.** There was one, and by the end it
 * held two buttons — the bell and the theme switch — plus a school name the
 * rail already shows. A full-width bar for two buttons is 48px of vertical
 * space spent on chrome, on screens where the content below it is a fleet
 * table or a live map. Both buttons moved into the rail's own header row,
 * beside the mark. The bar survives only below `lg`, where it is the one
 * thing that opens the drawer.
 *
 * The rail also narrows to its icons, remembered across visits, because the
 * screens that most want the width — the map, the org chart, a wide table —
 * are the ones where a reader already knows the navigation by heart.
 */
/** The bell's button on the rail, in the rail's own tokens. */
const SHELL_ICON = 'text-shell-muted hover:bg-shell-hover hover:text-shell-fg';

export function AppLayout({ navigation = [], title }) {
  const dispatch = useDispatch();
  const location = useLocation();
  const drawerOpen = useSelector(selectSidebarOpen);
  const railNarrow = useSelector(selectSidebarCollapsed);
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
  const account = (withSignOut, narrow = false) => (
    <div className={clsx('flex items-center gap-1 py-2', narrow ? 'flex-col px-1' : 'px-2')}>
      <NavLink
        to="/profile"
        onClick={close}
        title={narrow ? user?.fullName : undefined}
        className={clsx(
          'flex min-w-0 items-center gap-2 rounded-sm py-1.5 hover:bg-shell-hover',
          narrow ? 'justify-center px-1.5' : 'flex-1 px-1.5',
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
          {(user?.firstName?.[0] ?? '?').toUpperCase()}
        </span>
        {!narrow && (
          <span className="min-w-0 text-left">
            <span className="block truncate text-xs font-medium text-shell-fg">
              {user?.fullName}
            </span>
            <span className="block truncate text-[11px] text-shell-muted">
              {roleLabel(user?.role)}
            </span>
          </span>
        )}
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

  /**
   * The bell and the theme switch, in the rail's header row.
   *
   * Rendered only where the rail is full width. The drawer passes its own
   * close button as `headerAction` and the small-screen header keeps its own
   * copies, so exactly one of each control exists at any width.
   */
  const headerTools = (
    <>
      <ManualLink to="/manual" buttonClassName={SHELL_ICON} />
      <AskBar className={SHELL_ICON} />
      <NotificationBell align="left" buttonClassName={SHELL_ICON} />
      <ThemeToggle variant="shell" size="sm" />
    </>
  );

  const rail = ({ withSignOut = true, narrow = false, ...props } = {}) => (
    <SideNav
      sections={visible}
      title={title ?? 'Transport'}
      narrow={narrow}
      /* The switcher needs the width a rail has and a header row does not. */
      /*
       * An operator switches school here; everybody else is told which one
       * they are in. That line used to sit in the header bar, which no
       * longer exists on a wide screen.
       */
      headerExtra={
        isOperator ? (
          <SchoolSwitcher />
        ) : user?.school?.name ? (
          <p className="truncate text-sm font-medium text-shell-fg">{user.school.name}</p>
        ) : null
      }
      footer={account(withSignOut, narrow)}
      {...props}
    />
  );

  return (
    <AskProvider>
    <div className="min-h-screen bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* The rail, from `lg` up. */}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 hidden border-r border-shell-line lg:block',
          railNarrow ? 'w-16' : 'w-64',
        )}
      >
        {rail({
          narrow: railNarrow,
          headerTools: railNarrow ? null : headerTools,
          headerAction: (
            <IconButton
              icon={railNarrow ? PanelLeftOpen : PanelLeftClose}
              label={railNarrow ? 'Expand navigation' : 'Collapse navigation'}
              variant="shell"
              size="sm"
              onClick={() => dispatch(toggleSidebarCollapsed())}
            />
          ),
        })}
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

      <div className={clsx('transition-[padding] duration-200', railNarrow ? 'lg:pl-16' : 'lg:pl-64')}>
        {/*
          Small screens only. On a wide screen the rail carries the mark, the
          school, the bell, the theme switch and the way out, so a bar here
          would hold nothing that is not already on the page.
        */}
        <header className="sticky top-0 z-30 border-b border-gray-200 bg-white lg:hidden dark:border-gray-700 dark:bg-gray-800">
          <div className="mx-auto flex h-12 max-w-[1400px] items-center gap-2 px-3">
            <IconButton
              icon={Menu}
              label="Open navigation"
              size="sm"
              onClick={() => dispatch(toggleSidebar(true))}
            />

            {/* The mark lives in the rail; a narrow screen has no rail. */}
            <NavLink to="/" className="flex shrink-0 items-center gap-2">
              <Bus className="size-5 text-brand-500" aria-hidden="true" />
              <span className="hidden text-sm font-semibold text-gray-900 sm:block dark:text-gray-100">
                {title ?? 'Transport'}
              </span>
            </NavLink>

            <div className="ml-auto flex shrink-0 items-center gap-1">
              <ManualLink to="/manual" />
              <AskBar />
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
    </AskProvider>
  );
}

export default AppLayout;
