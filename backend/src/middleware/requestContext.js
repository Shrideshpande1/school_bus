/**
 * Request context.
 *
 * The first middleware in the chain. Gives every request a correlation ID that
 * travels through logs, error records and the error response, so a parent
 * reporting "it said something went wrong at 7:42" can be traced to one request.
 *
 * An inbound `x-correlation-id` is honoured — that is how a frontend retry or an
 * upstream proxy keeps a single logical operation together — but it is validated
 * first, because it ends up in log lines and must not carry injected content.
 */
import { correlationId as newCorrelationId } from '../utils/publicId.js';
import { logger } from '../config/logger.js';

const SAFE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function requestContext(req, res, next) {
  const inbound = req.get('x-correlation-id');
  req.correlationId = SAFE_ID.test(inbound ?? '') ? inbound : newCorrelationId();
  req.startedAt = process.hrtime.bigint();

  // Let the client correlate its own error reports with ours.
  res.setHeader('x-correlation-id', req.correlationId);

  req.log = logger.child({ correlationId: req.correlationId });

  next();
}

/** Elapsed milliseconds since the request entered the chain. */
export const elapsedMs = (req) =>
  req.startedAt ? Number(process.hrtime.bigint() - req.startedAt) / 1e6 : undefined;

export default requestContext;
