/**
 * Roadmap drift check.
 *
 * `ROADMAP.md` carries a summary table at the top and ninety-odd capability
 * rows below it. The summary was written by hand once and was wrong — it
 * claimed nine done for the school admin where the rows said eleven — and
 * nobody noticed, because nobody recounts ninety rows to check a header.
 *
 * A status document that can disagree with itself is worse than none: it is
 * the file you are meant to resume from, and a wrong number there is a wrong
 * decision about what to build next.
 *
 *   node scripts/check-roadmap.mjs
 *
 * Exits non-zero on any disagreement, so it can gate CI alongside the
 * constants check.
 */
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MARKS = [
  ['done', '✅'],
  ['partial', '🟡'],
  ['pending', '⬜'],
  ['deferred', '⛔'],
];

const problems = [];

const text = await readFile(resolve(root, 'ROADMAP.md'), 'utf8');

/* Every capability row: `| SA-01 | … | ✅ | … |` --------------------------- */

const rows = text.split('\n').filter((line) => /^\|\s*[A-Z]{2}-\d+\s*\|/.test(line));

if (rows.length === 0) {
  console.error('No capability rows found — has the table format changed?');
  process.exit(1);
}

const counted = Object.fromEntries(
  MARKS.map(([name, mark]) => [name, rows.filter((r) => r.includes(`| ${mark} |`)).length]),
);

const marked = Object.values(counted).reduce((a, b) => a + b, 0);
if (marked !== rows.length) {
  problems.push(
    `${rows.length - marked} row(s) carry no status mark, or carry one this check does not know`,
  );
}

/* Duplicate or missing ids ------------------------------------------------- */

const ids = rows.map((r) => r.match(/^\|\s*([A-Z]{2}-\d+)/)[1]);
const seen = new Set();
for (const id of ids) {
  if (seen.has(id)) problems.push(`duplicate id: ${id}`);
  seen.add(id);
}

/* The summary must agree with the rows ------------------------------------- */

const total = text.match(
  /\|\s*\*\*Total\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*/,
);

if (!total) {
  problems.push('no **Total** row in the summary table');
} else {
  const stated = total.slice(1, 5).map(Number);
  MARKS.forEach(([name], i) => {
    if (stated[i] !== counted[name]) {
      problems.push(
        `summary says ${stated[i]} ${name}, the rows say ${counted[name]}`,
      );
    }
  });
}

/* Every open row should say which milestone closes it ---------------------- */

const openWithoutPlan = rows.filter(
  (r) =>
    (r.includes('| 🟡 |') || r.includes('| ⬜ |')) &&
    !/M\d|not scheduled|B-\d/i.test(r),
);
for (const r of openWithoutPlan) {
  const id = r.match(/^\|\s*([A-Z]{2}-\d+)/)[1];
  problems.push(`${id} is open but names no milestone, bug or "not scheduled"`);
}

/* ------------------------------------------------------------------------- */

const summary = MARKS.map(([name]) => `${counted[name]} ${name}`).join(' · ');
console.log(`ROADMAP     ${rows.length} capabilities — ${summary}`);

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('\nThe summary is generated from the rows. Recount, do not retype.\n');
  process.exit(1);
}

console.log('ROADMAP     summary agrees with the rows.');
