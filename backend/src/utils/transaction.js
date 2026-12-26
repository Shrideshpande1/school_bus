/**
 * Running several writes as one.
 *
 * Two services had grown their own identical copy of this — `attendanceService`
 * and `studentService` — and a third was about to. Three copies of "how do we
 * open a transaction" is three places to get the fallback wrong, and the
 * fallback is the part that matters: MongoDB only offers transactions on a
 * replica set, and a single-node development server is not one. `supportsTransactions`
 * answers that once per process, and the callback is handed `null` for a
 * session when there is nothing to join — every `{ session }` option in the
 * body then quietly means "no session", which is what it should mean.
 *
 * So the writes still happen on a plain server; they are simply not atomic
 * there. That is a development concession, not a production one: `docker-compose`
 * runs a single-node replica set precisely so boarding and reconciliation get
 * the real thing.
 */
import mongoose from 'mongoose';

import { supportsTransactions } from '../config/db.js';

/**
 * @param {(session: import('mongoose').ClientSession | null) => Promise<any>} fn
 * @returns {Promise<any>} whatever `fn` returned
 */
export async function inTransaction(fn) {
  if (!(await supportsTransactions())) return fn(null);

  const session = await mongoose.startSession();

  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export default inTransaction;
