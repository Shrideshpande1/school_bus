/**
 * Crew-to-parent contact (`CA-08`, `CA-10`, `CA-11`).
 *
 * Every route hangs off a trip, because every crew message does. There is no
 * endpoint that takes a recipient: the audience is a rule the service
 * resolves from the manifest, and the absence of a "to" field is the feature
 * rather than an omission — it is what stops a crew member contacting a
 * parent outside the channel.
 *
 * `crew_message.send` is held by drivers and caretakers and by nobody else.
 * An administrator cannot send one on a crew's behalf: the message says "the
 * person with your child is telling you something", and that has to stay
 * true. The office's instrument is an announcement.
 */
import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { CREW_MESSAGE_AUDIENCE, CREW_MESSAGE_KIND } from '../../constants/domain.js';
import * as crewMessages from '../../services/crewMessageService.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/** What the office has been told its crews are telling families. */
router.get(
  '/crew-messages',
  authorize(P.CREW_MESSAGE_VIEW),
  validate({ query: z.object({ limit: z.coerce.number().int().positive().max(200).default(50) }) }),
  asyncHandler(async (req, res) => ok(res, await crewMessages.listRecent(contextFrom(req), req.query))),
);

router.get(
  '/trips/:tripId/messages',
  authorize(P.CREW_MESSAGE_VIEW),
  validate({ params: z.object({ tripId: objectId }) }),
  asyncHandler(async (req, res) =>
    ok(res, await crewMessages.listForTrip(contextFrom(req), req.params.tripId)),
  ),
);

/**
 * Send one.
 *
 * Note what the body does **not** contain: no recipient, no phone number, no
 * free-form title. A kind, who it concerns in the abstract, an optional line
 * of the crew member's own words, and — for a lateness message — how late.
 */
router.post(
  '/trips/:tripId/messages',
  writeLimiter,
  authorize(P.CREW_MESSAGE_SEND),
  validate({
    params: z.object({ tripId: objectId }),
    body: z.object({
      kind: z.enum(Object.values(CREW_MESSAGE_KIND)),
      audiences: z
        .array(z.enum(Object.values(CREW_MESSAGE_AUDIENCE)))
        .min(1, 'Say who should be told.')
        .max(3),
      delayMinutes: z.coerce.number().int().min(1).max(600).optional(),
      note: z.string().trim().max(400).optional(),
      /** Only for `CHILD_NOT_AT_STOP`; the service checks they are on this run. */
      studentId: objectId.optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    created(res, await crewMessages.send(contextFrom(req), req.params.tripId, req.body, { req })),
  ),
);

export default router;
