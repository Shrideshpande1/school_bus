/**
 * Test environment bootstrap.
 *
 * Runs before any test file's imports are evaluated, so `src/config/env.js`
 * already sees NODE_ENV=test and resolves `MONGODB_TEST_URI`. Without this the
 * suite would run against the development database and wipe it.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const envFile = resolve(here, '..', '.env');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.LOG_PRETTY = 'false';

// Secrets good enough for a test run, but only if .env did not supply real ones.
process.env.JWT_ACCESS_SECRET ||= 'test-access-secret-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret-at-least-32-characters-long-x';
process.env.MONGODB_TEST_URI ||= 'mongodb://localhost:27017/school_bus_test?replicaSet=rs0';

/*
 * The assistant never calls Google from a test run.
 *
 * `.env` is loaded above, so a developer with a real `GEMINI_API_KEY` would
 * otherwise have every run of the suite make live calls against a free tier
 * counted in a couple of hundred requests a day — spending the deployment's
 * budget on tests, and making the result depend on a third party being up.
 *
 * Unsetting it also puts the assistant on its no-model path, which is the
 * path a deployment without a key actually runs, and therefore the one worth
 * testing. The planner is exercised against a stub where it needs to be.
 */
delete process.env.GEMINI_API_KEY;

// A separate Redis database, so a test run cannot evict development state.
process.env.REDIS_KEY_PREFIX = 'schoolbus-test';

if (process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) {
  process.env.JWT_REFRESH_SECRET = `${process.env.JWT_REFRESH_SECRET}-refresh`;
}

// Guard against ever pointing the suite at a real database.
if (!/test/i.test(process.env.MONGODB_TEST_URI)) {
  throw new Error('MONGODB_TEST_URI must name a test database — refusing to run.');
}

// Production scrypt cost (2^16) would make a suite that creates hundreds of
// accounts take over an hour, and starves the event loop badly enough that
// MongoDB's heartbeat times out. env.js refuses this value outside tests.
process.env.PASSWORD_SCRYPT_COST = '12';
