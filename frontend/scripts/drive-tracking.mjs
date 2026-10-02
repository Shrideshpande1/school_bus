/**
 * Verify live tracking in a browser.
 *
 *   node scripts/drive-tracking.mjs [--headed]
 *
 * Opens the admin fleet map and a parent's view of their own child's bus, side
 * by side, while the GPS simulator drives a trip. Confirms the marker actually
 * moves, and — the part that matters — that the parent's page receives exactly
 * one bus.
 *
 * The isolation check reads the network payloads, not the rendered page. A
 * screen that *displays* one bus while *receiving* the whole fleet has already
 * leaked every child's location to anyone who opens dev tools.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.ADMIN_EMAIL ?? 'admin@xyzschool.test';
const PARENT = process.env.PARENT_EMAIL ?? 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outDir = resolve('screenshots/tracking');

const problems = [];
const log = (...args) => console.log(...args);

const signIn = async (page, email, expectUrl) => {
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(expectUrl, { timeout: 15_000 });
};

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });

  /* ---------------------------------------------------------------------- */
  /* Admin: the fleet map                                                    */
  /* ---------------------------------------------------------------------- */

  const adminContext = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await adminContext.newPage();

  admin.on('pageerror', (err) => problems.push(`admin uncaught: ${err.message}`));
  admin.on('response', (res) => {
    if (res.status() >= 500) problems.push(`admin HTTP ${res.status()}: ${res.url()}`);
  });

  log('\nSigning in as the school admin…');
  await signIn(admin, ADMIN, /\/dashboard/);

  await admin.goto(`${APP}/live`, { waitUntil: 'networkidle' });
  await admin.waitForTimeout(2500);
  await admin.screenshot({ path: resolve(outDir, '01-fleet-initial.png'), fullPage: true });

  // The indicator reads "Live" when connected and "Reconnecting…" otherwise.
  const header = (await admin.locator('header, h1').first().textContent()) ?? '';
  const pageText = (await admin.locator('body').textContent()) ?? '';
  const connected = /Live/.test(pageText) && !/Reconnecting/.test(pageText);

  log(`  socket connected: ${connected}`);
  if (!connected) problems.push('live fleet: socket did not report as connected');
  void header;

  /* ---------------------------------------------------------------------- */
  /* Parent: their own child's bus                                           */
  /* ---------------------------------------------------------------------- */

  const parentContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const parent = await parentContext.newPage();

  parent.on('pageerror', (err) => problems.push(`parent uncaught: ${err.message}`));

  /**
   * Record every bus id the parent's browser is *sent*, from any source.
   * Displaying one bus while receiving twelve is still a leak.
   */
  const busIdsSeenByParent = new Set();
  /** Where each id came from, so a leak can be traced rather than guessed at. */
  const busIdSources = new Map();
  /**
   * The buses this parent's children are actually on, taken from the
   * `/me/children` response as it arrives. Re-fetching from inside the page
   * does not work: the access token lives in a module variable, not a cookie,
   * so a bare `fetch` is unauthenticated.
   */
  const ownBusIds = new Set();

  const note = (id, source) => {
    busIdsSeenByParent.add(id);
    if (!busIdSources.has(id)) busIdSources.set(id, source);
  };

  parent.on('response', async (res) => {
    if (res.status() >= 500) problems.push(`parent HTTP ${res.status()}: ${res.url()}`);
    if (!res.url().includes('/api/v1/')) return;

    try {
      const body = await res.json();
      const found = new Set();
      collectBusIds(body?.data, found);

      const path = res.url().replace(/^https?:\/\/[^/]+/, '');
      for (const id of found) {
        note(id, path);
        // This endpoint returns only the signed-in parent's own children.
        if (path.includes('/me/children')) ownBusIds.add(id);
      }
    } catch {
      // Not JSON, or already consumed. Nothing to inspect.
    }
  });

  // Socket frames carry positions too, so they are inspected as well.
  parent.on('websocket', (ws) => {
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      // Capture the group rather than slicing by hand: counting the quotes in
      // `"busId":"` by eye is how this reported one bus as two.
      for (const [, id] of payload.matchAll(/"busId":"([a-f0-9]{24})"/g)) {
        note(id, 'websocket');
      }
    });
  });

  log('\nSigning in as a parent…');
  await signIn(parent, PARENT, /\/family/);
  await parent.waitForTimeout(1500);
  await parent.screenshot({ path: resolve(outDir, '02-family.png'), fullPage: true });

  const childCard = await parent.getByText('Track the bus').first().isVisible().catch(() => false);
  log(`  child with an assigned bus shown: ${childCard}`);

  if (childCard) {
    await parent.getByText('Track the bus').first().click();
    await parent.waitForURL(/\/family\/track/, { timeout: 10_000 });
    await parent.waitForTimeout(3000);
    await parent.screenshot({ path: resolve(outDir, '03-parent-track.png'), fullPage: true });
  }

  /* ---------------------------------------------------------------------- */
  /* Watch the bus move                                                      */
  /* ---------------------------------------------------------------------- */

  log('\nWatching for movement (the simulator should be running)…');

  const readFleetPositions = () =>
    admin.evaluate(() =>
      [...document.querySelectorAll('.leaflet-marker-icon')].map((el) => el.style.transform),
    );

  const before = await readFleetPositions();
  await admin.waitForTimeout(12_000);
  const after = await readFleetPositions();

  const moved = before.length > 0 && JSON.stringify(before) !== JSON.stringify(after);
  log(`  markers on the admin map: ${after.length}`);
  log(`  a marker moved within 12s: ${moved}`);

  if (after.length === 0) {
    problems.push('live fleet: no bus markers rendered — is the simulator running?');
  } else if (!moved) {
    problems.push('live fleet: no marker moved in 12s — positions are not updating');
  }

  await admin.screenshot({ path: resolve(outDir, '04-fleet-moving.png'), fullPage: true });
  await parent.screenshot({ path: resolve(outDir, '05-parent-moving.png'), fullPage: true });

  /* ---------------------------------------------------------------------- */
  /* The isolation check                                                     */
  /* ---------------------------------------------------------------------- */

  /*
   * The correct assertion is not "one bus". The seeded parent has three
   * children on three different buses — the brief's scenario — so a fixed
   * number would be wrong in either direction.
   *
   * What must hold is that every bus id reaching the parent is one of their own
   * children's, and that the fleet is strictly larger than what they received.
   */
  const fleetSize = await admin.evaluate(
    () => document.querySelectorAll('.leaflet-marker-icon').length,
  );

  log(`
  buses carrying this parent's children: ${ownBusIds.size}`);
  log(`  buses on the admin map: ${fleetSize}`);
  log(`  distinct bus ids reaching the parent's browser: ${busIdsSeenByParent.size}`);
  for (const [id, source] of busIdSources) {
    const own = ownBusIds.has(id);
    log(`    ${id}  from ${source}${own ? '' : '   <-- NOT THEIR CHILD'}`);
  }

  const foreign = [...busIdsSeenByParent].filter((id) => !ownBusIds.has(id));

  if (foreign.length > 0) {
    problems.push(
      `parent received ${foreign.length} bus id(s) not carrying any of their children: ${foreign.join(', ')}`,
    );
  }

  // The point of the check: the parent must not be getting the fleet.
  if (fleetSize > 1 && busIdsSeenByParent.size >= fleetSize) {
    problems.push(
      `parent received ${busIdsSeenByParent.size} bus ids against a fleet of ${fleetSize} — that is the whole fleet`,
    );
  }

  await browser.close();
}

/** Walk an arbitrary response body collecting anything that looks like a bus id. */
function collectBusIds(value, into, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return;

  if (Array.isArray(value)) {
    for (const item of value) collectBusIds(item, into, depth + 1);
    return;
  }

  for (const [key, val] of Object.entries(value)) {
    if (key === 'busId' && typeof val === 'string') into.add(val);
    else if (key === 'busId' && val?._id) into.add(String(val._id));
    else collectBusIds(val, into, depth + 1);
  }
}

main()
  .then(() => {
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nLive tracking verified: fleet map updates, and the parent receives only their own bus.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    for (const p of problems) log(`  - ${p}`);
    process.exit(1);
  });
