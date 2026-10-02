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
import tripRoutes from './trips.routes.js';
import trackingRoutes from './tracking.routes.js';
import notificationRoutes from './notifications.routes.js';
import emergencyRoutes from './emergencies.routes.js';
import dashboardRoutes from './dashboard.routes.js';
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

/**
 * These three routers are mounted at the root rather than under a prefix,
 * because their resources sit at top level in the documented API surface
 * (`/buses`, `/routes`, `/students`). Grouping them by file keeps related
 * permission checks together without inventing a URL segment for it.
 */
router.use(fleetRoutes); //     /contractors /buses /devices
router.use(transportRoutes); // /routes /stops /transport-assignments
router.use(peopleRoutes); //    /students /drivers /caretakers /teachers /classes
router.use(tripRoutes); //      /trips + attendance
router.use(trackingRoutes); //  /tracking
router.use(notificationRoutes); // /notifications
router.use(emergencyRoutes); //   /emergencies
router.use(dashboardRoutes); //   /dashboard

// Mounted in later milestones:
//   /incidents /announcements /complaints
//   /schools /users /audit-logs /error-logs

export default router;
