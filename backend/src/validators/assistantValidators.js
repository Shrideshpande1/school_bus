/**
 * What the assistant will accept as a question.
 *
 * Short, because the limit is a cost control as much as a validation rule:
 * every character typed here is a token paid for on a free tier counted in
 * hundreds of calls a day. 500 is several sentences — far more than any of
 * the question shapes need, and far less than a pasted document.
 */
import { z } from 'zod';

export const askBody = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Ask a question first.')
    .max(500, 'Keep the question under 500 characters.'),
});

export const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export default { askBody, historyQuery };
