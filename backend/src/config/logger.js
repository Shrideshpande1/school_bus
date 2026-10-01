/**
 * Application logger.
 *
 * One pino instance for the whole process. Child loggers carry the correlation
 * ID so every line emitted while handling a request can be traced back to it.
 * Redaction is configured here and cannot be bypassed by callers.
 */
import pino from 'pino';
import { env } from './env.js';
import { pinoRedactPaths, REDACTED } from '../utils/redact.js';

const transport =
  env.LOG_PRETTY && !env.isProduction
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss.l',
          ignore: 'pid,hostname',
          singleLine: false,
        },
      }
    : undefined;

export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  base: { env: env.NODE_ENV },
  redact: { paths: pinoRedactPaths, censor: REDACTED },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  transport,
});

/**
 * Logger bound to a request. Prefer `req.log` inside the request lifecycle; this
 * exists for services reached outside HTTP (workers, sockets, scripts).
 */
export const childLogger = (bindings) => logger.child(bindings);

export default logger;
