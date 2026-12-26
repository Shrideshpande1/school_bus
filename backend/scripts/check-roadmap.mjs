/**
 * `ROADMAP.md`'s summary table is counted, not typed.
 *
 * The file says so itself: *"The counts above are generated from the rows,
 * not typed. `npm run check:roadmap` recounts them and fails if they
 * disagree — they were wrong once, by hand, which is why."* The script that
 * sentence promises did not exist, which made the claim exactly the kind of
 * thing it was written to prevent.
 *
 * It reads the per-area tables, counts the status marks in each row, and
 * compares them with the summary at the top. A mismatch fails the build with
 * the corrected table, so fixing it is a copy and paste rather than an
 * arithmetic exercise at the end of a long day.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const roadmapPath = join(here, '..', '..', 'ROADMAP.md');
const source = readFileSync(roadmapPath, 'utf8');

const MARKS = { '✅': 'done', '🟡': 'partial', '⬜': 'pending', '⛔': 'deferred' };

/**
 * Which heading each capability table sits under.
 *
 * The summary names areas ("System Admin", "Platform and infrastructure")
 * that are `##` headings in the body, so the mapping is the heading text
 * itself and nothing has to be kept in step by hand.
 */
const counted = new Map();
let area = null;

for (const line of source.split('\n')) {
  const heading = line.match(/^##\s+(.+?)\s*$/);
  if (heading) {
    area = heading[1];
    continue;
  }

  // A capability row: `| SA-01 | ... | ✅ | ... |`
  const row = line.match(/^\|\s*([A-Z]{2}-\d{2})\s*\|.*?\|\s*(✅|🟡|⬜|⛔)\s*\|/u);
  if (!row || !area) continue;

  if (!counted.has(area)) counted.set(area, { done: 0, partial: 0, pending: 0, deferred: 0 });
  counted.get(area)[MARKS[row[2]]] += 1;
}

if (counted.size === 0) {
  console.error('Found no capability rows in ROADMAP.md. Has the table format changed?');
  process.exit(1);
}

/* What the summary claims --------------------------------------------------- */

const cell = (value) => (value === 0 ? '—' : String(value));

const claimed = new Map();
const summary = source.slice(
  source.indexOf('## Where things stand'),
  source.indexOf('Milestones M0'),
);

for (const line of summary.split('\n')) {
  const row = line.match(/^\|\s*([^|*][^|]*?)\s*\|\s*([\d—-]+)\s*\|\s*([\d—-]+)\s*\|\s*([\d—-]+)\s*\|\s*([\d—-]+)\s*\|/u);
  if (!row) continue;
  if (row[1] === 'Area') continue;

  const n = (text) => (text === '—' || text === '-' ? 0 : Number(text));
  claimed.set(row[1], {
    done: n(row[2]),
    partial: n(row[3]),
    pending: n(row[4]),
    deferred: n(row[5]),
  });
}

/* Compare -------------------------------------------------------------------- */

const problems = [];

for (const [name, actual] of counted) {
  const said = claimed.get(name);

  if (!said) {
    problems.push(`"${name}" has ${actual.done + actual.partial + actual.pending + actual.deferred} rows and no line in the summary.`);
    continue;
  }

  for (const key of ['done', 'partial', 'pending', 'deferred']) {
    if (said[key] !== actual[key]) {
      problems.push(`"${name}" ${key}: the summary says ${said[key]}, the rows say ${actual[key]}.`);
    }
  }
}

const totals = [...counted.values()].reduce(
  (sum, a) => ({
    done: sum.done + a.done,
    partial: sum.partial + a.partial,
    pending: sum.pending + a.pending,
    deferred: sum.deferred + a.deferred,
  }),
  { done: 0, partial: 0, pending: 0, deferred: 0 },
);

const saidTotal = claimed.get('**Total**');
if (saidTotal) {
  for (const key of ['done', 'partial', 'pending', 'deferred']) {
    if (saidTotal[key] !== totals[key]) {
      problems.push(`Total ${key}: the summary says ${saidTotal[key]}, the rows say ${totals[key]}.`);
    }
  }
}

if (problems.length > 0) {
  console.error('\nROADMAP.md’s summary disagrees with its own rows:\n');
  for (const problem of problems) console.error(`  · ${problem}`);

  console.error('\nThe table the rows actually add up to:\n');
  console.error('| Area | ✅ done | 🟡 partial | ⬜ pending | ⛔ deferred |');
  console.error('|---|---|---|---|---|');
  for (const [name, a] of counted) {
    console.error(
      `| ${name} | ${cell(a.done)} | ${cell(a.partial)} | ${cell(a.pending)} | ${cell(a.deferred)} |`,
    );
  }
  console.error(
    `| **Total** | **${totals.done}** | **${totals.partial}** | **${totals.pending}** | **${totals.deferred}** |\n`,
  );

  process.exit(1);
}

console.log(
  `ROADMAP.md adds up: ${totals.done} done, ${totals.partial} partial, ` +
    `${totals.pending} pending, ${totals.deferred} deferred across ${counted.size} areas.`,
);
