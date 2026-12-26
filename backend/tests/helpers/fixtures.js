/**
 * Test fixtures.
 *
 * Builds two complete, unrelated schools. Almost every security test in this
 * suite is some form of "can a user at school A reach something at school B",
 * so having two real tenants rather than one is the point.
 */
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../../src/config/db.js';
import { redis, disconnectRedis } from '../../src/config/redis.js';
import { School } from '../../src/models/School.js';
import { User } from '../../src/models/User.js';
import { Session } from '../../src/models/Session.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { SecurityLog } from '../../src/models/SecurityLog.js';
import { ErrorLog } from '../../src/models/ErrorLog.js';
import { createUser } from '../../src/services/authService.js';
import { ROLES } from '../../src/constants/roles.js';
import { SCHOOL_STATUS } from '../../src/constants/domain.js';

/** Long enough to satisfy the password policy, and obviously fake. */
export const TEST_PASSWORD = 'Test-Password-2026!';

/**
 * Connect, and nothing more.
 *
 * Dropping the database and rebuilding every index lives in
 * `tests/globalSetup.js` now. It is a once-per-run job, and doing it in each
 * file's `beforeAll` cost about twenty seconds a file — most of the
 * thirty-second hook budget, which at thirty-eight models began timing out
 * and reporting whole files as skipped rather than failed.
 *
 * `resetDb` still clears documents between files; the indexes that `resetDb`
 * cannot clean are handled once, before any file runs.
 */
export async function connectTestDb() {
  if (mongoose.connection.readyState !== 1) await connectDatabase({ retries: 3, delayMs: 500 });
  if (redis.status === 'wait' || redis.status === 'end') await redis.connect();
}

export async function closeTestDb() {
  await disconnectDatabase();
  await disconnectRedis();
}

/** Wipe every collection between test files. */
export async function resetDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  // Lockout counters and rate-limit state live in Redis.
  const testKeys = await redis.keys('*');
  if (testKeys.length) {
    // `redis` applies a key prefix, but KEYS returns the full names — strip it.
    const prefix = redis.options.keyPrefix ?? '';
    await redis.del(...testKeys.map((k) => (prefix && k.startsWith(prefix) ? k.slice(prefix.length) : k)));
  }
}

export function createSchool(overrides = {}) {
  return School.create({
    name: 'XYZ Public School',
    slug: `xyz-${Math.random().toString(36).slice(2, 8)}`,
    status: SCHOOL_STATUS.ACTIVE,
    timezone: 'Asia/Kolkata',
    ...overrides,
  });
}

let emailCounter = 0;
const uniqueEmail = (role) => `${role.toLowerCase()}.${(emailCounter += 1)}@example.test`;

export function createTestUser({ school, role, email, password = TEST_PASSWORD, ...rest }) {
  return createUser({
    schoolId: role === ROLES.SYSTEM_ADMIN ? null : school?._id,
    role,
    email: email ?? uniqueEmail(role),
    password,
    firstName: role.split('_')[0].toLowerCase().replace(/^./, (c) => c.toUpperCase()),
    lastName: 'Tester',
    ...rest,
  });
}

/**
 * Two schools, each with an admin and a parent, plus one platform operator.
 * Returns everything a test needs to attempt a crossing.
 */
export async function seedTwoSchools() {
  const schoolA = await createSchool({ name: 'Alpha Public School', slug: 'alpha-school' });
  const schoolB = await createSchool({ name: 'Beta International School', slug: 'beta-school' });

  const [adminA, parentA, teacherA, caretakerA, driverA] = await Promise.all([
    createTestUser({ school: schoolA, role: ROLES.SCHOOL_ADMIN, email: 'admin@alpha.test' }),
    createTestUser({ school: schoolA, role: ROLES.PARENT, email: 'parent@alpha.test' }),
    createTestUser({ school: schoolA, role: ROLES.TEACHER, email: 'teacher@alpha.test' }),
    createTestUser({ school: schoolA, role: ROLES.CARETAKER, email: 'caretaker@alpha.test' }),
    createTestUser({ school: schoolA, role: ROLES.DRIVER, email: 'driver@alpha.test' }),
  ]);

  const [adminB, parentB] = await Promise.all([
    createTestUser({ school: schoolB, role: ROLES.SCHOOL_ADMIN, email: 'admin@beta.test' }),
    createTestUser({ school: schoolB, role: ROLES.PARENT, email: 'parent@beta.test' }),
  ]);

  const systemAdmin = await createTestUser({
    role: ROLES.SYSTEM_ADMIN,
    email: 'ops@platform.test',
  });

  return {
    schoolA,
    schoolB,
    adminA,
    parentA,
    teacherA,
    caretakerA,
    driverA,
    adminB,
    parentB,
    systemAdmin,
  };
}

export const models = { School, User, Session, AuditLog, SecurityLog, ErrorLog };

/**
 * Wait for an asynchronously written log record.
 *
 * Audit and security logs are fire-and-forget on the request path by design —
 * failing a caretaker's boarding because a log write was slow would be the wrong
 * trade. That means a test asserting on one has to wait for it rather than
 * assume it has landed.
 */
export async function waitForLogs(model, query, { count = 1, timeoutMs = 3000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await model.find(query);
    if (found.length >= count) return found;
    if (Date.now() > deadline) return found;
    await new Promise((r) => setTimeout(r, 25));
  }
}
