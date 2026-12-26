/**
 * Global test setup — runs once for the whole suite.
 *
 * Dropping the database and rebuilding every index used to happen in each
 * test file's `beforeAll`. The guarantee it gives is worth keeping: `resetDb`
 * only clears documents, so without a rebuild an index left behind by an
 * earlier version of a schema survives and fails inserts in ways that look
 * like application bugs.
 *
 * But it is a **once per run** job that was being done once per file. At
 * thirty-eight models it costs around twenty seconds, which is most of a
 * thirty-second hook timeout — so the suite did not merely get slower, it
 * started failing in whole files at a time, with every test inside them
 * reported as skipped rather than failed.
 *
 * Doing it here keeps the guarantee and pays for it once. `fileParallelism`
 * is already off, so no file can be running while this does its work.
 */
import mongoose from 'mongoose';

export async function setup() {
  // The same ordering the per-file setup relied on: `tests/setup.js` points
  // the process at the test database before `config/env.js` is evaluated.
  await import('./setup.js');

  const { connectDatabase, disconnectDatabase } = await import('../src/config/db.js');
  await import('../src/models/index.js');

  await connectDatabase({ retries: 3, delayMs: 500 });

  await mongoose.connection.dropDatabase();

  /*
   * In parallel: thirty-eight models each doing a `listIndexes` and a
   * `createIndexes` is latency-bound, not CPU-bound, and the collections are
   * empty so there is nothing to contend over.
   */
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));

  await disconnectDatabase();
}

/*
 * No default export of an object: vitest accepts a named `setup`, or a
 * default that is itself a function, and rejects `export default { setup }`
 * with "default must be a function" — which it reports as a run with no
 * tests at all rather than as a configuration error.
 */
