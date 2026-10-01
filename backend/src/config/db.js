/**
 * MongoDB connection.
 *
 * The cluster is expected to be a replica set: boarding events and end-of-trip
 * reconciliation use multi-document transactions, which standalone mongod does
 * not support. Connection failures retry with backoff rather than crashing, so a
 * database blip does not take the API down with it — readiness reflects the real
 * state via `isDbHealthy()`.
 */
import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

const log = logger.child({ module: 'mongo' });

mongoose.set('strictQuery', true);
// Index building is a deployment concern, not a request-path concern.
mongoose.set('autoIndex', env.isDevelopment || env.isTest);

let connecting = null;

export async function connectDatabase({ retries = 10, delayMs = 2000 } = {}) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (connecting) return connecting;

  connecting = (async () => {
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        await mongoose.connect(env.mongoUri, {
          serverSelectionTimeoutMS: 8000,
          maxPoolSize: 20,
          minPoolSize: 2,
        });
        log.info({ database: mongoose.connection.name }, 'MongoDB connected');
        return mongoose.connection;
      } catch (err) {
        const last = attempt === retries;
        log.warn(
          { attempt, retries, err: err.message },
          last ? 'MongoDB connection failed' : 'MongoDB connection failed, retrying',
        );
        if (last) throw err;
        await new Promise((r) => setTimeout(r, delayMs * attempt));
      }
    }
    return null;
  })();

  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

mongoose.connection.on('disconnected', () => log.warn('MongoDB disconnected'));
mongoose.connection.on('reconnected', () => log.info('MongoDB reconnected'));
mongoose.connection.on('error', (err) => log.error({ err: err.message }, 'MongoDB error'));

export const isDbHealthy = () => mongoose.connection.readyState === 1;

/** True when the deployment can run multi-document transactions. */
export async function supportsTransactions() {
  try {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });
    return Boolean(info.setName);
  } catch {
    return false;
  }
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    log.info('MongoDB disconnected');
  }
}

export { mongoose };
export default mongoose;
