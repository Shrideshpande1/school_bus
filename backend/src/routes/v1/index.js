/**
 * API v1 router.
 *
 * Route groups are mounted here in the order listed in docs/API.md. Modules
 * arrive as later milestones land; this file is the index of what exists.
 */
import { Router } from 'express';
import authRoutes from './auth.routes.js';
import fleetRoutes from './fleet.routes.js';
import transportRoutes from './transport.routes.js';
import peopleRoutes from './people.routes.js';
import userRoutes from './users.routes.js';
import tripRoutes from './trips.routes.js';
import trackingRoutes from './tracking.routes.js';
import notificationRoutes from './notifications.routes.js';
import pushRoutes from './push.routes.js';
import announcementRoutes from './announcements.routes.js';
import calendarRoutes from './calendar.routes.js';
import complaintRoutes from './complaints.routes.js';
import fileRoutes, { signedDownloadRoutes } from './files.routes.js';
import crewMessageRoutes from './crewMessages.routes.js';
import billingRoutes from './billing.routes.js';
import emergencyRoutes from './emergencies.routes.js';
import deviationRoutes from './deviations.routes.js';
import incidentRoutes from './incidents.routes.js';
import schoolRoutes from './school.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import reportRoutes from './reports.routes.js';
import orgChartRoutes from './orgChart.routes.js';
import assistantRoutes from './assistant.routes.js';
import platformRoutes from './platform.routes.js';
import { env } from '../../config/env.js';

const router = Router();

/** Lets a client confirm which API it is talking to. */
router.get('/', (_req, res) =>
  res.json({
    success: true,
    data: {
      name: 'School Bus Management API',
      version: 'v1',
      environment: env.NODE_ENV,
      features: {
        googleAuth: env.googleEnabled,
        webPush: env.pushEnabled,
        /*
         * Two flags, not one. The assistant is always on — its deterministic
         * resolver needs no key — and the model behind it is optional. A
         * single boolean would make a deployment with no key look like a
         * deployment with no assistant, which is the wrong thing to tell a
         * client that has a perfectly usable reduced mode available to it.
         */
        assistant: true,
        assistantModel: env.assistant.modelEnabled,
      },
    },
  }),
);

router.use('/auth', authRoutes);

/*
 * Before the root-mounted routers below, deliberately.
 *
 * Those are mounted at '/' and each applies `requireTenant` at its own router
 * level, which in Express runs for *every* path under the mount — including
 * ones they do not define. The platform plane is the one part of the API that
 * is meaningful without a school, so it has to be matched before a tenant is
 * demanded of it.
 */
router.use('/platform', platformRoutes);

/*
 * Before the root-mounted routers for the same reason `platform` is: those
 * apply `requireTenant` at router level, which in Express runs for every path
 * under their mount. This router applies its own, per route.
 */
router.use('/assistant', assistantRoutes);

/*
 * And before them for a third reason: a signed download link carries its own
 * credential in the query string rather than an Authorization header, which
 * is the entire point of it — an `<img>` or a new tab cannot set a header. A
 * router mounted at '/' below would apply its own `authenticate` to this path
 * and refuse the link before it was ever read. A request without a token
 * falls through to the authenticated route in the same file.
 */
router.use(signedDownloadRoutes);

/*
 * Before them too, and for the same reason: the organisation chart is the one
 * tenant-scoped-looking path that is also meaningful without a tenant. A
 * system admin who has not chosen a school gets the platform tree from it,
 * and a `requireTenant` inherited from a router mounted at '/' would turn
 * that into "supply the x-school-id header".
 */
router.use(orgChartRoutes); //  /org-chart

/*
 * And before them for a third time, for the same reason again.
 *
 * A notification belongs to a *person*, not to a school — the inbox takes no
 * identifier and marking one read is filtered on `userId`. A system admin has
 * notifications and, between schools, no tenant; mounted after the routers
 * below, their own badge answered `TENANT_REQUIRED`, because Express had
 * already run a `requireTenant` belonging to a router that does not define
 * this path.
 */
router.use(notificationRoutes); // /notifications

/*
 * And for the fourth time, for the same reason. A push subscription belongs to
 * a browser and a person, not to a school — and the platform operator who most
 * wants a notification on their phone is precisely the one with no tenant
 * selected at the moment the alert fires.
 */
router.use(pushRoutes); // /push

/**
 * These three routers are mounted at the root rather than under a prefix,
 * because their resources sit at top level in the documented API surface
 * (`/buses`, `/routes`, `/students`). Grouping them by file keeps related
 * permission checks together without inventing a URL segment for it.
 */
router.use(fleetRoutes); //     /contractors /buses /devices
router.use(transportRoutes); // /routes /stops /transport-assignments
router.use(peopleRoutes); //    /students /drivers /caretakers /teachers /classes
router.use(userRoutes); //      /users — the accounts that can sign in
router.use(tripRoutes); //      /trips + attendance
router.use(trackingRoutes); //  /tracking
router.use(announcementRoutes); // /announcements + /me/announcements
router.use(calendarRoutes); //     /timetables /events /holidays + /me/calendar
router.use(complaintRoutes); //   /complaints
router.use(fileRoutes); //        /files + /me/files
router.use(crewMessageRoutes); // /crew-messages + /trips/:id/messages
router.use(billingRoutes); //     /billing — a school's own plan and invoices
router.use(emergencyRoutes); //   /emergencies
router.use(deviationRoutes); //   /route-deviations
router.use(incidentRoutes); //    /incidents + /trips/:id/incidents
router.use(schoolRoutes); //      /school — a school's own settings
router.use(dashboardRoutes); //   /dashboard
router.use(reportRoutes); //      /reports — attendance, punctuality, utilisation

// Mounted in later milestones:
//   /subscriptions

export default router;
