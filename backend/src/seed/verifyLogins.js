/**
 * Sign in as every seeded account and report what it actually gets.
 *
 *   npm run verify:logins
 *
 * Exists because a credentials document that was written by hand is a document
 * that drifts. This goes through the real login endpoint — same rate limits,
 * same password check, same permission resolution — so what it prints is what a
 * person will actually meet, not what the seeder intended.
 *
 * Also catches the gap that prompted it: a role defined in the permission
 * matrix with no account able to sign in as it.
 */
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
import '../models/index.js';

import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { ROLE_VALUES } from '../constants/roles.js';

const API = process.env.VERIFY_API ?? `http://localhost:${env.PORT}${env.API_PREFIX}`;
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const log = (...args) => console.error(...args);

/** One representative account per role, plus anything notable. */
const SAMPLES = [
  { role: 'SYSTEM_ADMIN', email: 'ops@platform.test' },
  { role: 'SCHOOL_ADMIN', email: 'admin@xyzschool.test' },
  { role: 'TRANSPORT_MANAGER', email: 'transport@xyzschool.test' },
  { role: 'CONTRACTOR_ADMIN', email: 'admin@abctransport.test' },
  { role: 'CONTRACTOR_ADMIN', email: 'admin@sharadatransport.test' },
  { role: 'DRIVER', email: 'rahul.patil@xyzschool.test' },
  // The solo driver on VAN-009: the same role, with the manifest.
  { role: 'DRIVER', email: 'vikram.salunkhe@xyzschool.test' },
  { role: 'CARETAKER', email: 'sneha.jadhav@xyzschool.test' },
  { role: 'TEACHER', email: 'sharma@xyzschool.test' },
  { role: 'PARENT', email: 'deshpande@example.test' },
];

async function signIn(email) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });

  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    return { ok: false, status: res.status, code: body?.error?.code, message: body?.error?.message };
  }
  return { ok: true, token: body.data.accessToken, user: body.data.user };
}

async function whoAmI(token) {
  const res = await fetch(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  return (await res.json()).data;
}

async function run() {
  await connectDatabase();

  const school = await School.findOne({ slug: 'xyz-public-school' }).lean();
  if (!school) {
    log('No demo school. Run: npm run seed');
    process.exit(1);
  }

  log(`Checking ${SAMPLES.length} accounts against ${API}\n`);

  const results = [];
  let failed = 0;

  for (const sample of SAMPLES) {
    const attempt = await signIn(sample.email);

    if (!attempt.ok) {
      log(`  FAIL  ${sample.email}  ->  ${attempt.code ?? attempt.status}: ${attempt.message ?? ''}`);
      failed += 1;
      continue;
    }

    const me = await whoAmI(attempt.token);
    const permissions = me?.permissions?.length ?? 0;

    // The role the server reports, not the one the sample claimed.
    const actualRole = attempt.user.role;
    const mismatch = actualRole !== sample.role;

    results.push({
      role: actualRole,
      email: sample.email,
      name: attempt.user.fullName,
      permissions,
      school: attempt.user.school?.name ?? '(platform-wide)',
      children: attempt.user.childCount,
    });

    log(
      `  ok    ${sample.email.padEnd(32)} ${actualRole.padEnd(18)} ${String(permissions).padStart(2)} permissions` +
        (mismatch ? `   <-- expected ${sample.role}` : ''),
    );

    if (mismatch) failed += 1;
  }

  /* Every role in the matrix must have somebody who can sign in as it. */
  const covered = new Set(results.map((r) => r.role));
  const uncovered = ROLE_VALUES.filter((role) => !covered.has(role));

  if (uncovered.length) {
    log(`\n  No account can sign in as: ${uncovered.join(', ')}`);
    failed += uncovered.length;
  }

  /* How many accounts exist in total, per role. */
  const counts = await User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }, { $sort: { _id: 1 } }]);

  log('\nAccounts in the database:');
  for (const { _id, n } of counts) log(`  ${_id.padEnd(20)} ${n}`);
  log(`  ${'TOTAL'.padEnd(20)} ${counts.reduce((sum, c) => sum + c.n, 0)}`);

  if (failed) {
    log(`\n${failed} problem(s).`);
    process.exitCode = 1;
  } else {
    log(`\nAll ${results.length} accounts sign in, and every role is covered.`);
  }
}

run()
  .then(async () => {
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(process.exitCode ?? 0);
  })
  .catch(async (err) => {
    log(`\nFailed: ${err.message}`);
    log('Is the API running?  npm run dev');
    await disconnectDatabase().catch(() => {});
    await disconnectRedis().catch(() => {});
    process.exit(1);
  });
