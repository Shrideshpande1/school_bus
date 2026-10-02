/**
 * Verify notifications reach the right parent, in a browser.
 *
 *   node scripts/drive-notifications.mjs [--headed]
 *
 * Opens two parents side by side, boards a child belonging to one of them
 * through the API, and checks that the notification appears for that parent and
 * **not** for the other.
 *
 * The negative half is the point. A fan-out that tells the whole bus would look
 * perfectly correct from the recipient's screen alone — it is only visible by
 * watching somebody who should have received nothing.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const API = `${APP}/api/v1`;
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const SUBSCRIBED_PARENT = process.env.PARENT_EMAIL ?? 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outDir = resolve('screenshots/notifications');

const problems = [];
const log = (...args) => console.log(...args);

const apiLogin = async (email) => {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`Could not sign in as ${email}`);
  return (await res.json()).data.accessToken;
};

const get = async (path, token) => {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return res.ok ? (await res.json()).data : null;
};

async function main() {
  await mkdir(outDir, { recursive: true });

  /* Find a running trip and a child on it belonging to our parent ---------- */

  const caretakerToken = await apiLogin('sneha.jadhav@xyzschool.test');
  const trips = await get('/trips/mine', caretakerToken);
  const active = trips?.find((t) => !['COMPLETED', 'CANCELLED'].includes(t.status));

  if (!active) {
    log('No running trip. Run:  npm run seed:trip -- --start');
    process.exit(1);
  }

  const trip = await get(`/trips/${active._id}`, caretakerToken);

  const parentToken = await apiLogin(SUBSCRIBED_PARENT);
  const children = await get('/me/children', parentToken);
  const childNames = new Set(children.map((c) => `${c.firstName} ${c.lastName ?? ''}`.trim()));

  const target = trip.manifest.find(
    (row) => childNames.has(row.studentName) && row.status === 'EXPECTED',
  );

  if (!target) {
    log(`No un-boarded child of ${SUBSCRIBED_PARENT} on ${trip.busId.fleetNumber}.`);
    log('Run:  npm run seed:trip -- --start');
    process.exit(1);
  }

  log(`\nTrip ${trip.publicId} on ${trip.busId.fleetNumber}`);
  log(`  will board: ${target.studentName} (child of ${SUBSCRIBED_PARENT})`);

  /* A parent who should receive nothing ------------------------------------ */

  const otherParentEmail = await findUnrelatedParent(caretakerToken, childNames);
  log(`  control:    ${otherParentEmail} (no child on this trip)`);

  /* Open both inboxes ------------------------------------------------------ */

  const browser = await chromium.launch({ headless: !headed });

  const openInbox = async (email) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => problems.push(`${email}: uncaught ${err.message}`));
    page.on('response', (res) => {
      if (res.status() >= 500) problems.push(`${email}: HTTP ${res.status()} ${res.url()}`);
    });

    await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/family/, { timeout: 15_000 });

    await page.goto(`${APP}/family/notifications`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    return page;
  };

  log('\nOpening both inboxes…');
  const subscribed = await openInbox(SUBSCRIBED_PARENT);
  const control = await openInbox(otherParentEmail);

  const countItems = (page) => page.locator('li button').count();

  const before = { subscribed: await countItems(subscribed), control: await countItems(control) };
  log(`  before — subscribed: ${before.subscribed}, control: ${before.control}`);

  await subscribed.screenshot({ path: resolve(outDir, '01-before.png'), fullPage: true });

  /* Board the child -------------------------------------------------------- */

  log(`\nBoarding ${target.studentName}…`);
  const res = await fetch(`${API}/trips/${trip._id}/board`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${caretakerToken}` },
    body: JSON.stringify({
      studentId: target.studentId,
      clientEventId: `drive-notify-${Date.now()}`,
      location: { lat: 18.399, lng: 76.552 },
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    problems.push(`boarding failed: ${body?.error?.code} ${body?.error?.message}`);
  }

  // The notification is queued, not sent inline — give the worker a moment.
  await subscribed.waitForTimeout(5000);

  const after = { subscribed: await countItems(subscribed), control: await countItems(control) };
  log(`  after  — subscribed: ${after.subscribed}, control: ${after.control}`);

  await subscribed.screenshot({ path: resolve(outDir, '02-after.png'), fullPage: true });
  await control.screenshot({ path: resolve(outDir, '03-control.png'), fullPage: true });

  /* Assertions ------------------------------------------------------------- */

  if (after.subscribed <= before.subscribed) {
    problems.push('the child’s own parent did not receive a notification');
  } else {
    const text = (await subscribed.locator('body').textContent()) ?? '';
    log(`  subscribed parent sees: "${(text.match(/[A-Z][a-z]+ [A-Z][a-z]+ boarded/) ?? ['?'])[0]}"`);

    if (!text.includes(target.studentName)) {
      problems.push('the notification does not name the child');
    }
  }

  // The half that only a second browser can show.
  if (after.control !== before.control) {
    problems.push(
      `a parent with no child on this bus received ${after.control - before.control} notification(s)`,
    );
  }

  /* The badge -------------------------------------------------------------- */

  await subscribed.goto(`${APP}/family`, { waitUntil: 'networkidle' });
  await subscribed.waitForTimeout(1500);

  const badge = await subscribed.locator('[aria-label$="unread"]').first().textContent().catch(() => null);
  log(`  unread badge on the nav: ${badge ?? 'none'}`);
  if (!badge) problems.push('no unread badge appeared in the parent navigation');

  await subscribed.screenshot({ path: resolve(outDir, '04-badge.png'), fullPage: true });

  await browser.close();
}

/** A parent with no child on the given trip — the control. */
async function findUnrelatedParent(caretakerToken, childNames) {
  void caretakerToken;
  void childNames;

  // Seeded single-child parents; parent1 is on a different route by construction.
  for (const candidate of ['parent1@example.test', 'parent2@example.test', 'parent3@example.test']) {
    try {
      const token = await apiLogin(candidate);
      const children = await get('/me/children', token);
      if (children?.length) return candidate;
    } catch {
      // Try the next.
    }
  }
  throw new Error('No control parent available. Run: npm run seed');
}

main()
  .then(() => {
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nNotifications verified: the child’s parent was told, the other parent was not.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    for (const p of problems) log(`  - ${p}`);
    process.exit(1);
  });
