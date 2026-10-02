import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import clsx from 'clsx';
import { Bus, ChevronLeft, ChevronRight, LogOut, Menu, X } from 'lucide-react';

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
 * The navigation runs **across the top**, as the reference does, rather than
 * down a sidebar. On a transport desk the content is the point — a fleet table
 * is wide and a live map wants every pixel — and a 256px rail spends a seventh
 * of a 1360px screen on eleven links somebody learns in a day. Moving it up
 * returns that width to the thing being looked at.
 *
 * The sections still exist in the definition and still carry their permissions;
 * they are flattened into one row here. A contractor and a school admin reach
 * the same component and see different links.
 *
 * Below `lg` it becomes a drawer, because eleven links do not fit across a
 * phone.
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
          (!item.roles || item.roles.includes(user?.role)),
      ),
    }))
    .filter((section) => section.items.length > 0);

  const links = visible.flatMap((section) => section.items);

  return (
    <div className="min-h-screen bg-[#f5f5f5] dark:bg-gray-900">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div className="mx-auto flex h-12 max-w-[1400px] items-center gap-2 px-3">
          <IconButton
            icon={Menu}
            label="Open navigation"
            size="sm"
            className="lg:hidden"
            onClick={() => dispatch(toggleSidebar(true))}
          />

          <NavLink to="/" className="flex shrink-0 items-center gap-2">
            <Bus className="size-5 text-brand-500" aria-hidden="true" />
            <span className="hidden text-sm font-semibold text-gray-900 sm:block dark:text-gray-100">
              {title ?? 'Transport'}
            </span>
          </NavLink>

          <TopNav links={links} />

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {/* The switcher needs ~250px it cannot have on a phone; it moves
                into the drawer there rather than pushing the header wide. */}
            {isOperator ? (
              <SchoolSwitcher className="hidden md:flex" />
            ) : (
              user?.school?.name && (
                <p className="hidden max-w-48 truncate text-xs text-gray-500 lg:block dark:text-gray-400">
                  {user.school.name}
                </p>
              )
            )}

            <ThemeToggle />

            <NavLink
              to="/profile"
              className="flex items-center gap-2 rounded-sm px-2 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
                {(user?.firstName?.[0] ?? '?').toUpperCase()}
              </span>
              <span className="hidden min-w-0 text-left xl:block">
                <span className="block truncate text-xs font-medium text-gray-900 dark:text-gray-100">
                  {user?.fullName}
                </span>
                <span className="block truncate text-[11px] text-gray-500 dark:text-gray-400">
                  {roleLabel(user?.role)}
                </span>
              </span>
            </NavLink>

            <IconButton
              icon={LogOut}
              label="Sign out"
              size="sm"
              onClick={() => dispatch(logout())}
            />
          </div>
        </div>
      </header>

      {/* Phone: the same links, grouped, as a drawer. */}
      {drawerOpen && (
        <>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => dispatch(toggleSidebar(false))}
            className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          />
          <nav
            aria-label="Main"
            className="fixed inset-y-0 left-0 z-50 w-64 overflow-y-auto border-r border-shell-line bg-shell px-3 py-3 lg:hidden"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold text-white">{title ?? 'Transport'}</span>
              <IconButton
                icon={X}
                label="Close navigation"
                size="sm"
                onClick={() => dispatch(toggleSidebar(false))}
              />
            </div>
            {isOperator && (
              <div className="mb-4 rounded-sm bg-white/5 p-2">
                <SchoolSwitcher />
              </div>
            )}

            {visible.map((section) => (
              <div key={section.label} className="mb-4">
                <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-shell-muted">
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
                            'flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm',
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
        </>
      )}

      <main id="main" className="mx-auto max-w-[1400px] px-3 py-3">
        <Outlet />
      </main>

      <ToastRegion />
    </div>
  );
}

/**
 * The desktop link row.
 *
 * Scrolls sideways once the links stop fitting, with the scrollbar hidden and
 * chevrons as the affordance. The chevrons are always mounted and toggled with
 * opacity rather than conditionally rendered — mounting them changes the nav's
 * width, which can flip it back and forth across the "does it fit" threshold
 * and make them flicker on resize. That reasoning is the reference's, and it is
 * right.
 */
function TopNav({ links }) {
  const nav = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = nav.current;
    if (!el) return undefined;

    const measure = () =>
      setEdges({
        left: el.scrollLeft > 1,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
      });

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [links.length]);

  // Bring the current page's link into view — otherwise landing deep in the
  // list leaves the active tab off-screen with no sign of where you are.
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
    });
  });

  const onScroll = () => {
    const el = nav.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 1,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
  };

  const scroll = (direction) =>
    nav.current?.scrollBy({ left: direction * 200, behavior: 'smooth' });

  return (
    <div className="hidden min-w-0 items-center lg:flex">
      <button
        type="button"
        onClick={() => scroll(-1)}
        aria-label="Scroll navigation left"
        tabIndex={edges.left ? 0 : -1}
        className={clsx(
          'shrink-0 rounded-sm p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700',
          edges.left ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <ChevronLeft className="size-4" />
      </button>

      <nav
        ref={nav}
        aria-label="Main"
        onScroll={onScroll}
        className="flex min-w-0 items-center gap-1 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {links.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              clsx(
                'shrink-0 whitespace-nowrap px-2 py-3 text-sm transition-colors',
                isActive
                  ? 'border-b-2 border-brand-500 font-medium text-brand-600 dark:text-brand-400'
                  : 'border-b-2 border-transparent text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white',
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      <button
        type="button"
        onClick={() => scroll(1)}
        aria-label="Scroll navigation right"
        tabIndex={edges.right ? 0 : -1}
        className={clsx(
          'shrink-0 rounded-sm p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700',
          edges.right ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

export default AppLayout;
