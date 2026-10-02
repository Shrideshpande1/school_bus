/**
 * Process entry point.
 *
 * Connects dependencies before accepting traffic, and shuts down gracefully: a
 * SIGTERM during a deploy must not drop a caretaker's boarding event midway
 * through a transaction.
 */
import { createServer } from 'node:http';
import { createApp } from './src/app.js';
import { env } from './src/config/env.js';
import { logger } from './src/config/logger.js';
import { connectDatabase, disconnectDatabase, supportsTransactions } from './src/config/db.js';
import { connectRedis, disconnectRedis } from './src/config/redis.js';
import { createSocketServer, closeSocketServer } from './src/sockets/index.js';
import { startWorkers, stopWorkers } from './src/jobs/index.js';
import { scheduleGpsWatch, closeQueues } from './src/queues/index.js';
import './src/models/index.js';

const log = logger.child({ module: 'server' });

async function start() {
  await connectDatabase();
  await connectRedis();

  /**
   * Boarding and end-of-trip reconciliation rely on multi-document
   * transactions. A standalone mongod silently cannot do that, so say so loudly
   * at boot rather than letting the first boarding event of the morning fail.
   */
  if (!(await supportsTransactions())) {
    log.warn(
      'MongoDB is not running as a replica set. Multi-document transactions are unavailable, ' +
        'which boarding and reconciliation depend on. Start the stack with: docker compose up -d',
    );
  }

  const app = createApp();
  const server = createServer(app);

  // Shares the HTTP server, so one port serves the API and the socket upgrade.
  createSocketServer(server);

  /*
   * Workers run in-process in development for convenience. That is fine at one
   * school and wrong at a hundred — a notification fan-out competing with
   * request handling for the event loop is exactly what `npm run worker` and
   * docs/DEPLOYMENT.md exist to avoid.
   */
  if (!env.isProduction) {
    startWorkers();
    await scheduleGpsWatch();
  }

  server.listen(env.PORT, () => {
    log.info(
      { port: env.PORT, env: env.NODE_ENV, googleAuth: env.googleEnabled },
      `API listening on http://localhost:${env.PORT}${env.API_PREFIX}`,
    );
  });

  /* Graceful shutdown ---------------------------------------------------- */

  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'Shutting down');

    // Stop accepting connections, let in-flight requests finish.
    server.close(async () => {
      // Sockets first: an open websocket keeps the server from closing.
      await closeSocketServer();
      await stopWorkers();
      await closeQueues();
      await disconnectDatabase();
      await disconnectRedis();
      log.info('Shutdown complete');
      process.exit(0);
    });

    // Do not hang forever on a stuck connection.
    setTimeout(() => {
      log.error('Forced shutdown after timeout');
      process.exit(1);
    }, 15_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  /**
   * An unhandled rejection means a code path we did not anticipate. Log it with
   * a stack and keep serving: killing the process would disconnect every bus
   * currently reporting its location.
   */
  process.on('unhandledRejection', (reason) => {
    log.error({ err: reason instanceof Error ? reason.stack : String(reason) }, 'Unhandled promise rejection');
  });

  // An uncaught exception leaves the process in an unknown state. Exit and let
  // the supervisor restart it cleanly.
  process.on('uncaughtException', (err) => {
    log.fatal({ err: err.stack }, 'Uncaught exception, exiting');
    void shutdown('uncaughtException');
  });

  return server;
}

start().catch((err) => {
  logger.fatal({ err: err.stack ?? err.message }, 'Failed to start server');
  process.exit(1);
});
