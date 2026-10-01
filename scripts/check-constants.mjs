/**
 * Constant drift check.
 *
 * The frontend mirrors the backend's role and permission vocabulary so the UI
 * can decide what to render. Duplication is the pragmatic choice — the two are
 * separately built and deployed — but duplication that nobody checks becomes
 * duplication that silently diverges.
 *
 * A permission added to the backend and forgotten on the frontend is a hidden
 * button. One removed from the backend and left on the frontend is a button that
 * 403s. Neither is a security hole, since the server decides either way, but
 * both are the kind of bug that is tedious to track down from a screenshot.
 *
 *   node scripts/check-constants.mjs
 *
 * Exits non-zero on any difference, so it can gate CI.
 */
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (p) => import(pathToFileURL(resolve(root, p)).href);

const problems = [];

const compare = (label, backend, frontend, { backendOnlyAllowed = [] } = {}) => {
  const b = new Set(Object.values(backend));
  const f = new Set(Object.values(frontend));
  const allowed = new Set(backendOnlyAllowed);

  const missingInFrontend = [...b].filter((v) => !f.has(v) && !allowed.has(v));
  const extraInFrontend = [...f].filter((v) => !b.has(v));

  for (const v of missingInFrontend) {
    problems.push(`${label}: "${v}" exists in the backend but not the frontend`);
  }
  for (const v of extraInFrontend) {
    problems.push(`${label}: "${v}" exists in the frontend but not the backend`);
  }

  const status = missingInFrontend.length + extraInFrontend.length === 0 ? 'ok' : 'DRIFT';
  console.log(`${label.padEnd(12)} backend ${String(b.size).padStart(3)}  frontend ${String(f.size).padStart(3)}  ${status}`);
};

/**
 * The backend needs real configuration to import its constants, because
 * `config/env.js` validates on load. These values are never used — nothing here
 * opens a connection.
 */
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://localhost:27017/noop';
process.env.MONGODB_TEST_URI = 'mongodb://localhost:27017/noop_test';
process.env.JWT_ACCESS_SECRET = 'constant-check-placeholder-secret-access-x';
process.env.JWT_REFRESH_SECRET = 'constant-check-placeholder-secret-refresh-y';

const [backendRoles, frontendRoles, backendPerms, frontendPerms] = await Promise.all([
  load('backend/src/constants/roles.js'),
  load('frontend/src/constants/roles.js'),
  load('backend/src/constants/permissions.js'),
  load('frontend/src/constants/permissions.js'),
]);

compare('ROLES', backendRoles.ROLES, frontendRoles.ROLES);
compare('PERMISSIONS', backendPerms.PERMISSIONS, frontendPerms.PERMISSIONS);

/** Every role must have a human label, or the UI shows a raw enum name. */
for (const role of Object.values(frontendRoles.ROLES)) {
  if (!frontendRoles.ROLE_LABELS[role]) {
    problems.push(`ROLE_LABELS: no label for "${role}" — the UI would show the raw enum name`);
  }
}

/** Every permission a role grants must actually exist. */
for (const [role, perms] of Object.entries(backendRoles.ROLE_PERMISSIONS)) {
  for (const p of perms) {
    if (!Object.values(backendPerms.PERMISSIONS).includes(p)) {
      problems.push(`ROLE_PERMISSIONS: role ${role} grants unknown permission "${p}"`);
    }
  }
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('\nUpdate the mirrored file so the two agree.\n');
  process.exit(1);
}

console.log('\nBackend and frontend constants agree.');
