/**
 * Milestone placeholders.
 *
 * Each of these is a real route with real navigation and real permission
 * gating — only the data is missing, and each says plainly which milestone
 * fills it in. That makes the shell walkable now, and makes it obvious what is
 * finished and what is not, which a blank page would not.
 */
import { Construction } from 'lucide-react';
import { Card, CardBody, EmptyState, PageHeader } from '../../components/ui/index.js';

function Pending({ title, description, milestone, delivers }) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <Card>
        <CardBody>
          <EmptyState
            icon={Construction}
            title={`Arriving in ${milestone}`}
            description={delivers}
          />
        </CardBody>
      </Card>
    </div>
  );
}

export const FleetDashboard = () => (
  <Pending
    title="Dashboard"
    description="Today's transport at a glance"
    milestone="M5"
    delivers="Live fleet status, active trips, students transported, delayed buses, route deviations and open emergencies."
  />
);

export const PeoplePage = () => (
  <Pending
    title="People"
    description="Drivers, caretakers, teachers and parents"
    milestone="M3"
    delivers="Staff and family records with their roles and school accounts."
  />
);

/* M4 — trips and attendance ------------------------------------------------ */

export const TripsPage = () => (
  <Pending
    title="Trips"
    description="Morning and afternoon runs"
    milestone="M4"
    delivers="Daily trip records with crew, manifest, timeline and end-of-trip reconciliation."
  />
);

/* M5 — realtime ------------------------------------------------------------ */

export const LiveFleetPage = () => (
  <Pending
    title="Live fleet"
    description="Where every bus is right now"
    milestone="M5"
    delivers="Live map, per-bus detail, GPS health, ETA and route-deviation alerts."
  />
);

export const SafetyPage = () => (
  <Pending
    title="Safety"
    description="Emergencies, deviations and incidents"
    milestone="M5"
    delivers="Open emergencies, route deviations awaiting a reason, offline devices and unresolved incidents."
  />
);

/* Crew --------------------------------------------------------------------- */

export const CrewTripPage = () => (
  <Pending
    title="Today's trip"
    description="Your assigned run"
    milestone="M4"
    delivers="Start and end trip, route and next stop, and live location reporting."
  />
);

export const CrewManifestPage = () => (
  <Pending
    title="Students"
    description="Board and drop off"
    milestone="M4"
    delivers="The student manifest with large on-board, dropped-off and absent actions, and an offline queue that drains on reconnect."
  />
);

export const CrewChecklistPage = () => (
  <Pending
    title="Vehicle checks"
    description="Before you set off"
    milestone="M4"
    delivers="The pre-trip inspection that must be completed before a trip can start."
  />
);

export const CrewEmergencyPage = () => (
  <Pending
    title="Emergency"
    description="Raise an alert"
    milestone="M5"
    delivers="One-tap emergency with type, automatic location capture and immediate notification to the school."
  />
);

/* Parent ------------------------------------------------------------------- */

export const FamilyPage = () => (
  <Pending
    title="My children"
    description="Today's transport"
    milestone="M5"
    delivers="Each child's bus, boarding status, current stop and estimated arrival."
  />
);

export const FamilyTrackPage = () => (
  <Pending
    title="Live bus"
    description="Follow your child's bus"
    milestone="M5"
    delivers="A live map of your child's bus only, with the route, stops and arrival estimate."
  />
);

export const FamilyNotificationsPage = () => (
  <Pending
    title="Updates"
    description="Boarding, arrival and school notices"
    milestone="M5"
    delivers="Boarding and drop-off confirmations, delays, deviations and school announcements."
  />
);

/* Platform ----------------------------------------------------------------- */

export const PlatformPage = () => (
  <Pending
    title="Platform"
    description="Schools, health and logs"
    milestone="M6"
    delivers="Schools, subscriptions, platform-wide error and security logs and usage analytics."
  />
);
