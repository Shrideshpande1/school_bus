/**
 * API v1 router.
 *
 * Route groups are mounted here in the order listed in docs/API.md. Modules
 * arrive as later milestones land; this file is the index of what exists.
 */
import { Router } from 'express';
import authRoutes from './auth.routes.js';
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

// Mounted in later milestones:
//   /schools /users /contractors /buses /devices /drivers /caretakers
//   /teachers /classes /students /parents /transport-assignments
//   /routes /stops /trips /tracking /incidents /emergencies
//   /notifications /audit-logs /error-logs

export default router;
