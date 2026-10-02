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
 */
import { createBrowserRouter } from 'react-router-dom';
import {
  Bus,
  Building2,
  LayoutDashboard,
  MapPin,
  Radio,
  Route as RouteIcon,
  ShieldAlert,
  Users,
  UserCog,
} from 'lucide-react';

import { RequireAuth, RequireGuest, RequirePermission, RoleHome } from './guards.jsx';
import { AppLayout } from '../layouts/AppLayout.jsx';
import { CrewLayout } from '../layouts/CrewLayout.jsx';
import { ParentLayout } from '../layouts/ParentLayout.jsx';
import { LoginPage } from '../modules/auth/LoginPage.jsx';
import { ProfilePage } from '../modules/auth/ProfilePage.jsx';
import { NotFoundPage, ForbiddenPage, RouteErrorPage } from '../modules/misc/ErrorPages.jsx';
import { PERMISSIONS as P } from '../constants/permissions.js';
import * as Pages from '../modules/dashboard/Placeholders.jsx';
import { BusesPage } from '../modules/buses/BusesPage.jsx';
import { ContractorsPage } from '../modules/contractors/ContractorsPage.jsx';
import { RoutesPage } from '../modules/routes/RoutesPage.jsx';
import { StudentsPage } from '../modules/students/StudentsPage.jsx';
import { CrewTripPage } from '../modules/crew/CrewTripPage.jsx';
import { CrewManifestPage } from '../modules/crew/CrewManifestPage.jsx';
import { CrewChecklistPage } from '../modules/crew/CrewChecklistPage.jsx';

/** Sidebar definition for the desk portals. Filtered by permission at render. */
const adminNavigation = [
  {
    label: 'Operations',
    items: [
      { to: '/dashboard', end: true, label: 'Dashboard', icon: LayoutDashboard },
      { to: '/live', label: 'Live fleet', icon: Radio, permissions: [P.LIVE_LOCATION_VIEW] },
      { to: '/trips', label: 'Trips', icon: RouteIcon, permissions: [P.TRIP_VIEW] },
      { to: '/safety', label: 'Safety', icon: ShieldAlert, permissions: [P.INCIDENT_VIEW, P.EMERGENCY_VIEW] },
    ],
  },
  {
    label: 'Fleet',
    items: [
      { to: '/buses', label: 'Buses', icon: Bus, permissions: [P.BUS_VIEW] },
      { to: '/contractors', label: 'Contractors', icon: Building2, permissions: [P.CONTRACTOR_VIEW] },
      { to: '/routes', label: 'Routes & stops', icon: MapPin, permissions: [P.ROUTE_VIEW] },
    ],
  },
  {
    label: 'People',
    items: [
      { to: '/students', label: 'Students', icon: Users, permissions: [P.STUDENT_VIEW] },
      { to: '/people', label: 'Staff & parents', icon: UserCog, permissions: [P.DRIVER_VIEW, P.PARENT_VIEW] },
    ],
  },
];

/** Wraps an element in a permission gate. */
const gated = (permissions, element, { requireAll = false } = {}) => (
  <RequirePermission permissions={permissions} requireAll={requireAll}>
    {element}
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
              { path: 'dashboard', element: <Pages.FleetDashboard /> },
              { path: 'live', element: gated([P.LIVE_LOCATION_VIEW], <Pages.LiveFleetPage />) },
              { path: 'trips', element: gated([P.TRIP_VIEW], <Pages.TripsPage />) },
              { path: 'safety', element: gated([P.INCIDENT_VIEW, P.EMERGENCY_VIEW], <Pages.SafetyPage />) },
              { path: 'buses', element: gated([P.BUS_VIEW], <BusesPage />) },
              { path: 'contractors', element: gated([P.CONTRACTOR_VIEW], <ContractorsPage />) },
              { path: 'routes', element: gated([P.ROUTE_VIEW], <RoutesPage />) },
              { path: 'students', element: gated([P.STUDENT_VIEW], <StudentsPage />) },
              { path: 'people', element: gated([P.DRIVER_VIEW, P.PARENT_VIEW], <Pages.PeoplePage />) },
              { path: 'platform', element: gated([P.CROSS_TENANT_ACCESS], <Pages.PlatformPage />) },
              { path: 'profile', element: <ProfilePage /> },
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
              { path: 'emergency', element: gated([P.EMERGENCY_CREATE], <Pages.CrewEmergencyPage />) },
            ],
          },

          /* Parent */
          {
            path: 'family',
            element: <ParentLayout />,
            children: [
              { index: true, element: gated([P.CHILD_VIEW], <Pages.FamilyPage />) },
              { path: 'track', element: gated([P.LIVE_LOCATION_VIEW], <Pages.FamilyTrackPage />) },
              { path: 'notifications', element: gated([P.NOTIFICATION_VIEW], <Pages.FamilyNotificationsPage />) },
              // The same profile screen, inside the parent shell: reaching the
              // admin layout would show a sidebar filtered down to nothing.
              { path: 'account', element: <ProfilePage /> },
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
