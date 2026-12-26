/**
 * Background workers.
 *
 *   npm run worker
 *
 * Runs in its own process. A notification fan-out or a stale-GPS sweep must not
 * compete with request handling for the event loop — a bus reporting its
 * position every five seconds is the thing that must stay responsive.
 *
 * In development `npm run dev` starts these in-process for convenience, which
 * is fine at one school and wrong at a hundred; `docs/DEPLOYMENT.md` says to
 * run the worker separately in production.
 */
import { Worker } from 'bullmq';
import { bullConnection } from '../config/redis.js';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { logger } from '../config/logger.js';
import {
  QUEUE,
  scheduleGpsWatch,
  scheduleDocumentExpiry,
  closeQueues,
} from '../queues/index.js';
import '../models/index.js';

import { deliver } from '../services/notificationService.js';
import { sweepStaleDevices } from './gpsWatch.js';
import { sweepExpiringDocuments } from './documentExpiry.js';
import { sweepExpiringSubscriptions } from './subscriptionExpiry.js';

const log = logger.child({ module: 'worker' });

const workers = [];

export function startWorkers() {
  const notifications = new Worker(
    QUEUE.NOTIFICATIONS,
    async (job) => {
      const result = await deliver(job.data);
      return result;
    },
    {
      connection: bullConnection,
      // Modest: each job writes a handful of documents and emits a socket
      // event. Raising this trades latency for database pressure.
      concurrency: 5,
    },
  );

  const gpsWatch = new Worker(QUEUE.GPS_WATCH, () => sweepStaleDevices(), {
    connection: bullConnection,
    concurrency: 1,
  });

  /*
   * Both daily sweeps ride one queue and one job. They run at the same hour,
   * neither is heavy, and a second repeating queue would be a second thing
   * to notice had stopped.
   */
  const documentExpiry = new Worker(
    QUEUE.DOCUMENT_EXPIRY,
    async () => {
      const documents = await sweepExpiringDocuments();
      const subscriptions = await sweepExpiringSubscriptions();
      return { documents, subscriptions };
    },
    { connection: bullConnection, concurrency: 1 },
  );

  for (const worker of [notifications, gpsWatch, documentExpiry]) {
    worker.on('failed', (job, err) => {
      log.error(
        { queue: worker.name, jobId: job?.id, attempt: job?.attemptsMade, err: err.message },
        'Job failed',
      );
    });
    worker.on('error', (err) => log.error({ queue: worker.name, err: err.message }, 'Worker error'));
    workers.push(worker);
  }

  log.info({ queues: workers.map((w) => w.name) }, 'Workers started');
  return workers;
}

export async function stopWorkers() {
  await Promise.allSettled(workers.map((w) => w.close()));
  workers.length = 0;
}

/* Standalone -------------------------------------------------------------- */

/** True when this file was run directly rather than imported by the server. */
const isMain = process.argv[1]?.endsWith('jobs/index.js');

if (isMain) {
  await connectDatabase();
  startWorkers();
  await scheduleGpsWatch();
  await scheduleDocumentExpiry();

  const shutdown = async (signal) => {
    log.info({ signal }, 'Stopping workers');
    await stopWorkers();
    await closeQueues();
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

export default { startWorkers, stopWorkers };
