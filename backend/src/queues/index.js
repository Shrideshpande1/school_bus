/**
 * Background queues.
 *
 * docs/WORKFLOWS.md §1: boarding a student saves the event and *queues* the
 * notification. The API must not wait on delivery — a caretaker tapping a name
 * on a moving bus should get their confirmation in milliseconds, not after a
 * push service has been contacted for each of a child's guardians.
 *
 * BullMQ on the same Redis as live tracking. Separate queues per concern, so a
 * backlog of notifications cannot delay a GPS sample and vice versa.
 */
import { Queue } from 'bullmq';
import { bullConnection } from '../config/redis.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'queues' });

export const QUEUE = Object.freeze({
  NOTIFICATIONS: 'notifications',
  GPS_WATCH: 'gps-watch',
  DOCUMENT_EXPIRY: 'document-expiry',
});

/**
 * Shared job options.
 *
 * Retries are bounded and backed off: a push service that is briefly down
 * should be retried, but a notification about a child boarding is worthless
 * twenty minutes later, so it is not retried forever.
 *
 * Completed jobs are kept briefly for debugging and then dropped; failures are
 * kept longer, because those are the ones somebody will want to look at.
 */
const defaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
};

export const notificationQueue = new Queue(QUEUE.NOTIFICATIONS, {
  connection: bullConnection,
  defaultJobOptions,
});

/**
 * Stale-GPS escalation.
 *
 * A separate queue because its jobs are *repeating* rather than one-off, and
 * mixing a scheduled sweep into the notification queue would make a backlog of
 * one look like a backlog of the other.
 */
export const gpsWatchQueue = new Queue(QUEUE.GPS_WATCH, {
  connection: bullConnection,
  defaultJobOptions: { ...defaultJobOptions, attempts: 1 },
});

/**
 * Document expiry (`SC-22`).
 *
 * Its own queue for the same reason the GPS sweep has one: a repeating daily
 * job mixed into the notification queue would make a backlog of one look like
 * a backlog of the other.
 */
export const documentExpiryQueue = new Queue(QUEUE.DOCUMENT_EXPIRY, {
  connection: bullConnection,
  defaultJobOptions: { ...defaultJobOptions, attempts: 1 },
});

/**
 * Enqueue a notification fan-out.
 *
 * Deliberately swallows its own errors. A queue that is unreachable must not
 * fail the boarding that triggered it: the event is already durably recorded,
 * and a missing notification is a smaller harm than a caretaker being told
 * their tap did not register.
 */
export async function enqueueNotification(payload) {
  if (env.isTest) return null;

  try {
    return await notificationQueue.add('notify', payload);
  } catch (err) {
    log.error({ err: err.message, event: payload?.event }, 'Could not enqueue a notification');
    return null;
  }
}

/** Register the repeating stale-GPS sweep. Idempotent across restarts. */
export async function scheduleGpsWatch() {
  if (env.isTest) return;

  try {
    await gpsWatchQueue.add(
      'sweep',
      {},
      {
        // A fixed job id means a restart replaces the schedule rather than
        // stacking a second copy of it.
        repeat: { every: Math.max(15_000, env.GPS_STALE_WARNING_SECONDS * 1000) },
        jobId: 'gps-stale-sweep',
      },
    );
    log.info('Stale-GPS sweep scheduled');
  } catch (err) {
    log.error({ err: err.message }, 'Could not schedule the stale-GPS sweep');
  }
}

/**
 * Register the daily document-expiry sweep. Idempotent across restarts.
 *
 * Daily, and early: an expiry is a date rather than a moment, and a school
 * that learns at 02:00 that a certificate lapsed has the working day to do
 * something about it.
 */
export async function scheduleDocumentExpiry() {
  if (env.isTest) return;

  try {
    await documentExpiryQueue.add(
      'sweep',
      {},
      { repeat: { pattern: '0 2 * * *' }, jobId: 'document-expiry-sweep' },
    );
    log.info('Document expiry sweep scheduled');
  } catch (err) {
    log.error({ err: err.message }, 'Could not schedule the document expiry sweep');
  }
}

export async function closeQueues() {
  await Promise.allSettled([
    notificationQueue.close(),
    gpsWatchQueue.close(),
    documentExpiryQueue.close(),
  ]);
  log.info('Queues closed');
}

export default {
  notificationQueue,
  gpsWatchQueue,
  documentExpiryQueue,
  enqueueNotification,
  scheduleGpsWatch,
  scheduleDocumentExpiry,
};
