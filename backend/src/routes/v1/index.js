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
import emergencyRoutes from './emergencies.routes.js';
import deviationRoutes from './deviations.routes.js';
import schoolRoutes from './school.routes.js';
import dashboardRoutes from './dashboard.routes.js';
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
      features: { googleAuth: env.googleEnabled },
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
router.use(notificationRoutes); // /notifications
router.use(emergencyRoutes); //   /emergencies
router.use(deviationRoutes); //   /route-deviations
router.use(schoolRoutes); //      /school — a school's own settings
router.use(dashboardRoutes); //   /dashboard

// Mounted in later milestones:
//   /incidents /announcements /complaints /subscriptions

export default router;
