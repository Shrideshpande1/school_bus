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
  BarChart3,
  BookOpen,
  Bus,
  Building2,
  CalendarDays,
  Globe,
  CreditCard,
  FolderOpen,
  MessagesSquare,
  GraduationCap,
  LayoutDashboard,
  MapPin,
  Megaphone,
  Network,
  Radio,
  Route as RouteIcon,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  UserCog,
} from 'lucide-react';

import { RequireAuth, RequireGuest, RequirePermission, RoleHome } from './guards.jsx';
import { DeskLayout } from '../layouts/DeskLayout.jsx';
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
const ReportsPage = lazy(() => import('../modules/reports/ReportsPage.jsx'));
const OrgChartPage = lazy(() => import('../modules/orgchart/OrgChartPage.jsx'));
const CrewTripPage = lazy(() => import('../modules/crew/CrewTripPage.jsx'));
const CrewManifestPage = lazy(() => import('../modules/crew/CrewManifestPage.jsx'));
const CrewChecklistPage = lazy(() => import('../modules/crew/CrewChecklistPage.jsx'));
const CrewEmergencyPage = lazy(() => import('../modules/crew/CrewEmergencyPage.jsx'));
const CrewMessagePage = lazy(() => import('../modules/crew/CrewMessagePage.jsx'));
const FamilyPage = lazy(() => import('../modules/parent/FamilyPage.jsx'));
const FamilyTrackPage = lazy(() => import('../modules/parent/FamilyTrackPage.jsx'));
const NotificationCentrePage = lazy(() => import('../modules/notifications/NotificationCentrePage.jsx'));
const AnnouncementsPage = lazy(() => import('../modules/announcements/AnnouncementsPage.jsx'));
const CalendarPage = lazy(() => import('../modules/calendar/CalendarPage.jsx'));
const FamilyCalendarPage = lazy(() => import('../modules/parent/FamilyCalendarPage.jsx'));
const ComplaintsPage = lazy(() => import('../modules/complaints/ComplaintsPage.jsx'));
const FamilyQueriesPage = lazy(() => import('../modules/parent/FamilyQueriesPage.jsx'));
const DocumentsPage = lazy(() => import('../modules/files/DocumentsPage.jsx'));
const FamilyFilesPage = lazy(() => import('../modules/parent/FamilyFilesPage.jsx'));
const FamilyJourneyPage = lazy(() => import('../modules/parent/FamilyJourneyPage.jsx'));
const SchoolBillingPage = lazy(() => import('../modules/billing/SchoolBillingPage.jsx'));
/*
 * The manual. Lazy like everything else, and worth the split: it is ten
 * questions of prose and ten charts, and nobody downloads it until they open
 * it.
 */
const ManualPage = lazy(() => import('../modules/manual/ManualPage.jsx'));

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
      // First, because it is where a school administrator lands and where the
      // structural work is done. The screens below it are the day's operations.
      { to: '/org-chart', label: 'Organisation', icon: Network, permissions: [P.ORG_CHART_VIEW] },
      { to: '/dashboard', end: true, label: 'Dashboard', icon: LayoutDashboard },
      { to: '/live', label: 'Live fleet', icon: Radio, permissions: [P.LIVE_LOCATION_VIEW] },
      { to: '/trips', label: 'Trips', icon: RouteIcon, permissions: [P.TRIP_VIEW] },
      { to: '/safety', label: 'Safety', icon: ShieldAlert, permissions: [P.INCIDENT_VIEW, P.EMERGENCY_VIEW] },
      { to: '/announcements', label: 'Announcements', icon: Megaphone, permissions: [P.ANNOUNCEMENT_CREATE] },
      /*
       * Timetables, events and holidays. Read by every staff role, which is
       * why the gate is `event.view` and not the manage permissions — a
       * teacher reaches the same screen and finds only the timetable tab.
       */
      { to: '/calendar', label: 'Calendar', icon: CalendarDays, permissions: [P.EVENT_VIEW, P.TIMETABLE_VIEW] },
      /*
       * The queue (`SC-30`) and a teacher's own list (`TE-07`) are the same
       * screen; the server decides which rows each of them is shown.
       */
      { to: '/queries', label: 'Queries', icon: MessagesSquare, permissions: [P.COMPLAINT_VIEW] },
      { to: '/documents', label: 'Documents', icon: FolderOpen, permissions: [P.FILE_VIEW] },
      /*
       * `SC-18`, `TM-07`. Held by the school administrator and the transport
       * manager and by nobody else: a contractor does not hold `reports.view`
       * (`CO-05`), so the item is filtered out for them rather than offering a
       * link that answers 403.
       */
      { to: '/reports', label: 'Reports', icon: BarChart3, permissions: [P.REPORTS_VIEW] },
      // `SC-19`. A school's own plan, usage and invoices — read-only.
      { to: '/billing', label: 'Billing', icon: CreditCard, permissions: [P.SUBSCRIPTION_VIEW] },
    ],
  },
  {
    label: 'Fleet',
    tenantScoped: true,
    items: [
      { to: '/buses', label: 'Buses', icon: Bus, permissions: [P.BUS_VIEW] },
      {
        to: '/contractors',
        label: 'Contractors',
        icon: Building2,
        permissions: [P.CONTRACTOR_VIEW],
        // A firm holds `contractor.view` to read its own record, not to
        // browse a directory of firms that contains only itself (`CO-06`).
        notRoles: [ROLES.CONTRACTOR_ADMIN],
      },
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
  /*
   * The manual, in its own group at the foot of the rail.
   *
   * Not `tenantScoped` and behind no permission: a system admin with no school
   * selected still needs to be told what the order of work is, and that is the
   * state they are in when they most need telling.
   */
  {
    label: 'Help',
    items: [{ to: '/manual', label: 'Manual', icon: BookOpen }],
  },
];

/**
 * The contractor's own portal (`CO-06`).
 *
 * The isolation beneath this has been done since `PL-28` — every shared
 * screen already shows a haulage firm only its own rows, and the server
 * enforces it rather than the navigation. What was left was that the thing
 * on screen still read as *a school's admin shell with the rows removed*,
 * which is a different product from the one a contractor was sold.
 *
 * So this is not a filter over `adminNavigation`; it is its own list, and
 * the differences are the point:
 *
 *   **The groups are named from the firm's side.** "My fleet", not "Fleet" —
 *   and no "People" group, because the people a contractor employs are their
 *   crew, not a school's staff and parents.
 *
 *   **Nothing here is a directory of one.** No Contractors item: a firm
 *   holds `contractor.view` to read its own record. It reaches that record
 *   from its own profile, not by browsing a list containing itself.
 *
 *   **Items a contractor's permissions would technically pass but that are
 *   not theirs are absent.** Announcements, Calendar and Queries are the
 *   school's channels into the firm, and they arrive through the
 *   notification bell; putting a school's own publishing screens in a
 *   haulier's sidebar is the exact failure this row describes.
 *
 * Every screen it points at is the same component the school sees. The
 * narrowing is `services/scopeService.js` and is default-deny; nothing here
 * is a security control, and it must never be mistaken for one.
 */
const contractorNavigation = [
  {
    label: 'My work',
    tenantScoped: true,
    items: [
      { to: '/dashboard', end: true, label: 'Today', icon: LayoutDashboard },
      { to: '/live', label: 'Where my buses are', icon: Radio, permissions: [P.LIVE_LOCATION_VIEW] },
      { to: '/trips', label: 'My trips', icon: RouteIcon, permissions: [P.TRIP_VIEW] },
      {
        to: '/safety',
        label: 'Breakdowns & incidents',
        icon: ShieldAlert,
        permissions: [P.INCIDENT_VIEW],
      },
    ],
  },
  {
    label: 'My fleet',
    tenantScoped: true,
    items: [
      { to: '/buses', label: 'My buses', icon: Bus, permissions: [P.BUS_VIEW] },
      { to: '/people', label: 'My drivers & caretakers', icon: UserCog, permissions: [P.DRIVER_VIEW] },
      /* `CO-04`. Vehicle papers — the reason a contractor holds `file.view`. */
      { to: '/documents', label: 'Vehicle documents', icon: FolderOpen, permissions: [P.FILE_VIEW] },
      { to: '/routes', label: 'Routes I run', icon: MapPin, permissions: [P.ROUTE_VIEW] },
    ],
  },
  {
    label: 'Help',
    items: [{ to: '/manual', label: 'Manual', icon: BookOpen }],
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
            element: <DeskLayout admin={adminNavigation} contractor={contractorNavigation} />,
            children: [
              { path: 'dashboard', element: gated([P.TRIP_VIEW], <OperationsDashboard />) },
              { path: 'live', element: gated([P.LIVE_LOCATION_VIEW], <LiveFleetPage />) },
              { path: 'trips', element: gated([P.TRIP_VIEW], <TripsPage />) },
              { path: 'safety', element: gated([P.INCIDENT_VIEW, P.EMERGENCY_VIEW], <SafetyPage />) },
              { path: 'org-chart', element: gated([P.ORG_CHART_VIEW], <OrgChartPage />) },
              { path: 'notifications', element: gated([P.NOTIFICATION_VIEW], <NotificationCentrePage />) },
              { path: 'announcements', element: gated([P.ANNOUNCEMENT_CREATE], <AnnouncementsPage />) },
              { path: 'calendar', element: gated([P.EVENT_VIEW, P.TIMETABLE_VIEW], <CalendarPage />) },
              { path: 'queries', element: gated([P.COMPLAINT_VIEW], <ComplaintsPage />) },
              { path: 'documents', element: gated([P.FILE_VIEW], <DocumentsPage />) },
              { path: 'reports', element: gated([P.REPORTS_VIEW], <ReportsPage />) },
              { path: 'billing', element: gated([P.SUBSCRIPTION_VIEW], <SchoolBillingPage />) },
              { path: 'buses', element: gated([P.BUS_VIEW], <BusesPage />) },
              { path: 'contractors', element: gated([P.CONTRACTOR_VIEW], <ContractorsPage />) },
              { path: 'routes', element: gated([P.ROUTE_VIEW], <RoutesPage />) },
              { path: 'students', element: gated([P.STUDENT_VIEW], <StudentsPage />) },
              { path: 'people', element: gated([P.DRIVER_VIEW, P.PARENT_VIEW], <PeoplePage />) },
              { path: 'my-classes', element: gated([P.CLASS_VIEW], <MyClassesPage />) },
              { path: 'platform', element: gated([P.CROSS_TENANT_ACCESS], <PlatformPage />) },
              { path: 'settings', element: gated([P.SCHOOL_VIEW], <SettingsPage />) },
              { path: 'profile', element: screen(<ProfilePage />) },
              /*
               * No permission gate. The manual is the screen somebody opens
               * when another one has already refused them, and a help page
               * that can itself answer 403 is worse than none.
               */
              { path: 'manual', element: screen(<ManualPage />) },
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
              { path: 'message', element: gated([P.CREW_MESSAGE_SEND], <CrewMessagePage />) },
              // The crew hold `notification.view` and, until M13, had no
              // screen for it: a school announcement reached everyone except
              // the people driving the buses.
              { path: 'notifications', element: gated([P.NOTIFICATION_VIEW], <NotificationCentrePage />) },
              // The same page inside the crew shell, so opening it does not
              // take a driver out of the interface they are working in.
              { path: 'manual', element: screen(<ManualPage />) },
            ],
          },

          /* Parent */
          {
            path: 'family',
            element: <ParentLayout />,
            children: [
              { index: true, element: gated([P.CHILD_VIEW], <FamilyPage />) },
              { path: 'track', element: gated([P.LIVE_LOCATION_VIEW], <FamilyTrackPage />) },
              /*
                `PA-05` and `PA-06`. A parent has held `route.view`,
                `stop.view` and `child.transport.view` since M3 and nothing in
                this shell called the endpoints that answer them.
              */
              {
                path: 'journey',
                element: gated([P.CHILD_TRANSPORT_VIEW], <FamilyJourneyPage />),
              },
              { path: 'calendar', element: gated([P.EVENT_VIEW], <FamilyCalendarPage />) },
              { path: 'queries', element: gated([P.COMPLAINT_VIEW], <FamilyQueriesPage />) },
              { path: 'files', element: gated([P.FILE_VIEW], <FamilyFilesPage />) },
              { path: 'notifications', element: gated([P.NOTIFICATION_VIEW], <NotificationCentrePage />) },
              // The same profile screen inside the parent shell: the admin
              // layout would show a sidebar filtered down to nothing.
              { path: 'account', element: screen(<ProfilePage />) },
              { path: 'manual', element: screen(<ManualPage />) },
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
