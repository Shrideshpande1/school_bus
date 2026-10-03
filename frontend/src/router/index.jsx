/**
 * Routes.
 *
 * Three shells, chosen by role: a desk portal for school staff and contractors,
 * a crew interface for drivers and caretakers, and a parent view. Each route
 * declares the permission it needs, so a contractor and a school admin reach
 * the same router and see different menus.
 *
 * This is navigation, not security. The server checks the same permission on
 * every request (ADR-009).
 *
 * Screens are lazy-loaded per route. A parent on a phone — which is most of
 * this product's traffic — should not download the fleet administration
 * screens they can never open, and a caretaker on a weak connection should not
 * wait for the charting library before seeing their manifest.
 */
import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import {
  Bus,
  Building2,
  Globe,
  GraduationCap,
  LayoutDashboard,
  MapPin,
  Radio,
  Route as RouteIcon,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  UserCog,
} from 'lucide-react';

import { RequireAuth, RequireGuest, RequirePermission, RoleHome } from './guards.jsx';
import { AppLayout } from '../layouts/AppLayout.jsx';
import { CrewLayout } from '../layouts/CrewLayout.jsx';
import { ParentLayout } from '../layouts/ParentLayout.jsx';
import { LoadingState } from '../components/ui/index.js';
import { NotFoundPage, ForbiddenPage, RouteErrorPage } from '../modules/misc/ErrorPages.jsx';
import { PERMISSIONS as P } from '../constants/permissions.js';
import { ROLES } from '../constants/roles.js';

/* Eager: the login screen is the first thing most sessions render. */
import { LoginPage } from '../modules/auth/LoginPage.jsx';

const ProfilePage = lazy(() => import('../modules/auth/ProfilePage.jsx'));
const BusesPage = lazy(() => import('../modules/buses/BusesPage.jsx'));
const ContractorsPage = lazy(() => import('../modules/contractors/ContractorsPage.jsx'));
const RoutesPage = lazy(() => import('../modules/routes/RoutesPage.jsx'));
const StudentsPage = lazy(() => import('../modules/students/StudentsPage.jsx'));
const LiveFleetPage = lazy(() => import('../modules/tracking/LiveFleetPage.jsx'));
const TripsPage = lazy(() => import('../modules/trips/TripsPage.jsx'));
const PeoplePage = lazy(() => import('../modules/people/PeoplePage.jsx'));
const PlatformPage = lazy(() => import('../modules/platform/PlatformPage.jsx'));
const MyClassesPage = lazy(() => import('../modules/teacher/MyClassesPage.jsx'));
const SettingsPage = lazy(() => import('../modules/settings/SettingsPage.jsx'));
const SafetyPage = lazy(() => import('../modules/safety/SafetyPage.jsx'));
const OperationsDashboard = lazy(() => import('../modules/dashboard/OperationsDashboard.jsx'));
const CrewTripPage = lazy(() => import('../modules/crew/CrewTripPage.jsx'));
const CrewManifestPage = lazy(() => import('../modules/crew/CrewManifestPage.jsx'));
const CrewChecklistPage = lazy(() => import('../modules/crew/CrewChecklistPage.jsx'));
const CrewEmergencyPage = lazy(() => import('../modules/crew/CrewEmergencyPage.jsx'));
const FamilyPage = lazy(() => import('../modules/parent/FamilyPage.jsx'));
const FamilyTrackPage = lazy(() => import('../modules/parent/FamilyTrackPage.jsx'));
const NotificationsPage = lazy(() => import('../modules/parent/NotificationsPage.jsx'));

/**
 * Sidebar definition for the desk portals. Filtered by permission at render.
 *
 * `tenantScoped` marks a group whose screens are meaningless without a school.
 * Only a system admin can be signed in without one, and for them those
 * groups are hidden until they pick a school — offering a link that can only
 * answer "this endpoint requires a school" is worse than not offering it.
 */
const adminNavigation = [
  {
    label: 'Operations',
    tenantScoped: true,
    items: [
      { to: '/dashboard', end: true, label: 'Dashboard', icon: LayoutDashboard },
      { to: '/live', label: 'Live fleet', icon: Radio, permissions: [P.LIVE_LOCATION_VIEW] },
      { to: '/trips', label: 'Trips', icon: RouteIcon, permissions: [P.TRIP_VIEW] },
      { to: '/safety', label: 'Safety', icon: ShieldAlert, permissions: [P.INCIDENT_VIEW, P.EMERGENCY_VIEW] },
    ],
  },
  {
    label: 'Fleet',
    tenantScoped: true,
    items: [
      { to: '/buses', label: 'Buses', icon: Bus, permissions: [P.BUS_VIEW] },
      { to: '/contractors', label: 'Contractors', icon: Building2, permissions: [P.CONTRACTOR_VIEW] },
      { to: '/routes', label: 'Routes & stops', icon: MapPin, permissions: [P.ROUTE_VIEW] },
    ],
  },
  {
    label: 'People',
    tenantScoped: true,
    items: [
      /*
       * Role-filtered, not permission-filtered: every administrator holds
       * `class.view`, but only a teacher has classes *of their own*, and
       * `/me/classes` answers 404 for anyone without a Teacher record. This is
       * navigation shaping, which is what this file is for — the server still
       * decides who may read what.
       */
      {
        to: '/my-classes',
        label: 'My classes',
        icon: GraduationCap,
        permissions: [P.CLASS_VIEW],
        roles: [ROLES.TEACHER],
      },
      { to: '/students', label: 'Students', icon: Users, permissions: [P.STUDENT_VIEW] },
      { to: '/people', label: 'Staff & parents', icon: UserCog, permissions: [P.DRIVER_VIEW, P.PARENT_VIEW] },
      { to: '/settings', label: 'Settings', icon: SlidersHorizontal, permissions: [P.SCHOOL_VIEW] },
    ],
  },
  /*
   * Only a system admin sees this group at all; for everyone else the
   * whole section is filtered out rather than rendered empty.
   */
  {
    label: 'Platform',
    items: [
      { to: '/platform', label: 'All schools', icon: Globe, permissions: [P.CROSS_TENANT_ACCESS] },
    ],
  },
];

/** Wrap a lazy screen so its chunk can load without blanking the shell. */
const screen = (element) => (
  <Suspense fallback={<LoadingState label="Loading…" className="py-16" />}>{element}</Suspense>
);

/** Wrap a lazy screen in a permission gate. */
const gated = (permissions, element, { requireAll = false } = {}) => (
  <RequirePermission permissions={permissions} requireAll={requireAll}>
    {screen(element)}
  </RequirePermission>
);

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      /* Public ---------------------------------------------------------- */
      {
        element: <RequireGuest />,
        children: [{ path: '/login', element: <LoginPage /> }],
      },

      /* Authenticated --------------------------------------------------- */
      {
        element: <RequireAuth />,
        children: [
          // Sends each role to the place that is actually useful to it.
          { index: true, element: <RoleHome /> },

          /* Desk portals */
          {
            element: <AppLayout navigation={adminNavigation} title="Transport" />,
            children: [
              { path: 'dashboard', element: gated([P.TRIP_VIEW], <OperationsDashboard />) },
              { path: 'live', element: gated([P.LIVE_LOCATION_VIEW], <LiveFleetPage />) },
              { path: 'trips', element: gated([P.TRIP_VIEW], <TripsPage />) },
              { path: 'safety', element: gated([P.INCIDENT_VIEW, P.EMERGENCY_VIEW], <SafetyPage />) },
              { path: 'buses', element: gated([P.BUS_VIEW], <BusesPage />) },
              { path: 'contractors', element: gated([P.CONTRACTOR_VIEW], <ContractorsPage />) },
              { path: 'routes', element: gated([P.ROUTE_VIEW], <RoutesPage />) },
              { path: 'students', element: gated([P.STUDENT_VIEW], <StudentsPage />) },
              { path: 'people', element: gated([P.DRIVER_VIEW, P.PARENT_VIEW], <PeoplePage />) },
              { path: 'my-classes', element: gated([P.CLASS_VIEW], <MyClassesPage />) },
              { path: 'platform', element: gated([P.CROSS_TENANT_ACCESS], <PlatformPage />) },
              { path: 'settings', element: gated([P.SCHOOL_VIEW], <SettingsPage />) },
              { path: 'profile', element: screen(<ProfilePage />) },
            ],
          },

          /* Crew — driver and caretaker */
          {
            path: 'crew',
            element: <CrewLayout />,
            children: [
              { index: true, element: gated([P.TRIP_VIEW], <CrewTripPage />) },
              { path: 'manifest', element: gated([P.MANIFEST_VIEW], <CrewManifestPage />) },
              { path: 'checklist', element: gated([P.CHECKLIST_SUBMIT], <CrewChecklistPage />) },
              { path: 'emergency', element: gated([P.EMERGENCY_CREATE], <CrewEmergencyPage />) },
            ],
          },

          /* Parent */
          {
            path: 'family',
            element: <ParentLayout />,
            children: [
              { index: true, element: gated([P.CHILD_VIEW], <FamilyPage />) },
              { path: 'track', element: gated([P.LIVE_LOCATION_VIEW], <FamilyTrackPage />) },
              { path: 'notifications', element: gated([P.NOTIFICATION_VIEW], <NotificationsPage />) },
              // The same profile screen inside the parent shell: the admin
              // layout would show a sidebar filtered down to nothing.
              { path: 'account', element: screen(<ProfilePage />) },
            ],
          },

          { path: 'forbidden', element: <ForbiddenPage /> },
        ],
      },

      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export default router;
