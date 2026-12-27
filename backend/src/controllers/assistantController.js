/**
 * The assistant's HTTP adapter. Thin by contract (docs/CODING_STANDARDS.md).
 */
import { ok } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { contextFrom } from './crudController.js';
import * as assistantService from '../services/assistant/index.js';

export const ask = asyncHandler(async (req, res) =>
  ok(
    res,
    await assistantService.ask(contextFrom(req), {
      question: req.body.question,
      correlationId: req.correlationId,
    }),
  ),
);

export const status = asyncHandler(async (req, res) =>
  ok(res, await assistantService.status(contextFrom(req))),
);

export const history = asyncHandler(async (req, res) =>
  ok(res, await assistantService.history(contextFrom(req), { limit: req.query.limit })),
);

export default { ask, status, history };
