/**
 * The two copies of the permission list must agree.
 *
 * `backend/src/constants/permissions.js` is the one that decides anything;
 * `frontend/src/constants/permissions.js` is a copy the UI reads to hide
 * controls a role cannot use. A copy is the right call — shipping the
 * backend's module to the browser would couple the bundle to the server's
 * import graph — but a copy that drifts is worse than no copy at all: a
 * screen that hides a button the server would have allowed looks like a
 * missing feature, and one that shows a button the server refuses looks like
 * a bug in whatever the button does.
 *
 * `CLAUDE.md` and `ROADMAP.md` have both referred to `npm run check:constants`
 * since M13. It did not exist. This is it.
 *
 * It also asserts the thing `ROADMAP.md` says it should: **every permission
 * belongs to at least one role.** Nothing fails a permission no role holds,
 * so one that belongs to nobody is dead weight that reads as a feature —
 * which is exactly how the roadmap's list of "permissions that enforce
 * nothing" grew to twelve entries without anybody noticing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');

const problems = [];

/* The two lists ------------------------------------------------------------ */

const { PERMISSIONS } = await import('../src/constants/permissions.js');
const { ROLE_PERMISSIONS } = await import('../src/constants/roles.js');

/**
 * Read the frontend's copy as text rather than importing it.
 *
 * It is an ESM module in another package with its own resolution, and
 * importing across the boundary would make this script depend on the
 * frontend's build. The file is a flat object literal of string constants,
 * so a regex is honest here in a way it usually is not.
 */
const frontendSource = readFileSync(
  join(repo, 'frontend', 'src', 'constants', 'permissions.js'),
  'utf8',
);

const frontend = new Map();
for (const [, key, value] of frontendSource.matchAll(/^\s*([A-Z0-9_]+):\s*'([^']+)',/gm)) {
  frontend.set(key, value);
}

const backend = new Map(Object.entries(PERMISSIONS));

for (const [key, value] of backend) {
  if (!frontend.has(key)) {
    problems.push(`frontend is missing ${key} ('${value}')`);
  } else if (frontend.get(key) !== value) {
    problems.push(`${key} is '${value}' in the backend and '${frontend.get(key)}' in the frontend`);
  }
}

for (const [key, value] of frontend) {
  if (!backend.has(key)) problems.push(`frontend has ${key} ('${value}'), the backend does not`);
}

/* Permissions nobody holds -------------------------------------------------- */

const held = new Set(Object.values(ROLE_PERMISSIONS).flat());
const orphans = [...backend.entries()].filter(([, value]) => !held.has(value));

if (orphans.length > 0) {
  problems.push(
    `these permissions belong to no role, so nothing can ever satisfy them: ${orphans
      .map(([key]) => key)
      .join(', ')}`,
  );
}

/* Report -------------------------------------------------------------------- */

if (problems.length > 0) {
  console.error('\nThe permission constants disagree:\n');
  for (const problem of problems) console.error(`  · ${problem}`);
  console.error(
    '\nFix both copies in the same change. The frontend copy is read by every ' +
      'permission-gated control in the UI.\n',
  );
  process.exit(1);
}

console.log(
  `Permissions agree: ${backend.size} on both sides, and every one belongs to at least one role.`,
);
