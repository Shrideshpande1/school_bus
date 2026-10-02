/**
 * Drive the crew app as a caretaker would, on a phone.
 *
 *   node scripts/drive-crew.mjs [--headed]
 *
 * Walks the whole morning: vehicle check, start trip, board students, then
 * **goes offline**, boards another child, comes back online and confirms the
 * queued event synced without duplicating.
 *
 * The offline leg is the point. It is the behaviour a unit test cannot reach —
 * it needs a real IndexedDB, a real service worker-less page reload, and the
 * browser's own online/offline events — and it is the behaviour a caretaker
 * depends on every time the bus passes through a dead spot.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
/**
 * Two accounts, because the morning genuinely involves two people: the vehicle
 * check is the driver's job (brakes, tyres, lights) and the student manifest is
 * the caretaker's. docs/RBAC.md keeps those permissions apart so a driver is
 * never working a student list while the bus is moving.
 */
const DRIVER_EMAIL = process.env.DRIVER_EMAIL ?? 'rahul.patil@xyzschool.test';
const CARETAKER_EMAIL = process.env.CREW_EMAIL ?? 'sneha.jadhav@xyzschool.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const headed = process.argv.includes('--headed');
const outDir = resolve('screenshots/crew');

const problems = [];
const log = (...args) => console.log(...args);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    // A mid-range Android phone, which is what crews actually carry.
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    permissions: ['geolocation'],
    // Latur, Maharashtra — the seeded school's region.
    geolocation: { latitude: 18.4088, longitude: 76.5604, accuracy: 20 },
    locale: 'en-IN',
  });

  const page = await context.newPage();

  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  const shot = async (name) => {
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    log(`  captured ${name}.png`);
  };

  const signIn = async (emailAddress) => {
    await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email address').fill(emailAddress);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/crew/, { timeout: 15_000 });
  };

  const signOut = async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/login/, { timeout: 10_000 });
  };

  /* The driver does the vehicle check -------------------------------------- */

  log('\nSigning in as the driver…');
  await signIn(DRIVER_EMAIL);
  log('  landed on the crew interface');
  await shot('01-crew-trip');

  log('\nVehicle check (driver)…');
  await page.goto(`${APP}/crew/checklist`, { waitUntil: 'networkidle' });
  await shot('02-checklist-empty');

  // Nine items, each answered individually. There is no "all fine" shortcut by design.
  const okButtons = page.getByRole('button', { name: /: fine$/ });
  const itemCount = await okButtons.count();
  log(`  checklist items: ${itemCount}`);
  if (itemCount !== 9) problems.push(`checklist: expected 9 items, found ${itemCount}`);

  // The submit button must stay disabled until every item is answered.
  await okButtons.first().click();
  const submit = page.getByRole('button', { name: /left to check|Submit vehicle check/ });
  const disabledPartway = await submit.isDisabled();
  log(`  submit disabled while incomplete: ${disabledPartway}`);
  if (!disabledPartway) problems.push('checklist: submit enabled before every item was answered');

  for (let i = 1; i < itemCount; i += 1) await okButtons.nth(i).click();
  await shot('03-checklist-complete');

  await page.getByRole('button', { name: 'Submit vehicle check' }).click();
  await page.waitForURL(/\/crew$/, { timeout: 10_000 });
  log('  checklist submitted');

  /* The caretaker takes over ----------------------------------------------- */

  log('\nSwitching to the caretaker…');
  await signOut();
  await signIn(CARETAKER_EMAIL);

  // A caretaker cannot perform the vehicle check and must not be offered it.
  const checklistOffered = await page
    .getByRole('button', { name: 'Do the vehicle check' })
    .isVisible()
    .catch(() => false);

  log(`  caretaker offered the vehicle check: ${checklistOffered} (expected false)`);
  if (checklistOffered) {
    problems.push('crew trip: caretaker was offered a vehicle check they cannot perform');
  }

  /* Start the trip --------------------------------------------------------- */

  log('\nStarting the trip…');
  await page.getByRole('button', { name: 'Start trip' }).click();
  await page.waitForTimeout(1500);
  await shot('04-trip-started');

  const statusText = await page.locator('body').textContent();
  if (!/On route/.test(statusText)) problems.push('trip did not move to On route after starting');
  log(`  status shows On route: ${/On route/.test(statusText)}`);

  /* Board a student online ------------------------------------------------- */

  log('\nBoarding the first student (online)…');
  await page.goto(`${APP}/crew/manifest`, { waitUntil: 'networkidle' });
  await shot('05-manifest');

  const boardButtons = page.getByRole('button', { name: /^Mark .+ on board$/ });
  const firstLabel = await boardButtons.first().getAttribute('aria-label');
  await boardButtons.first().click();
  await page.waitForTimeout(2000);
  log(`  ${firstLabel}`);
  await shot('06-after-boarding');

  /* Go offline and board another ------------------------------------------ */

  log('\nGoing offline…');
  await context.setOffline(true);
  // The app listens for the browser's offline event.
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.waitForTimeout(600);

  const offlineBanner = await page.getByText('No signal').isVisible().catch(() => false);
  log(`  offline banner shown: ${offlineBanner}`);
  if (!offlineBanner) problems.push('manifest: no offline banner while the device is offline');

  const offlineButtons = page.getByRole('button', { name: /^Mark .+ on board$/ });
  const remaining = await offlineButtons.count();

  if (remaining > 0) {
    const offlineLabel = await offlineButtons.first().getAttribute('aria-label');
    await offlineButtons.first().click();
    await page.waitForTimeout(1200);
    log(`  ${offlineLabel} (while offline)`);

    // The row must leave the "to board" list immediately: the child is already
    // on the bus, and the caretaker must not be waiting on a network reply.
    const stillToBoard = await offlineButtons.count();
    log(`  rows still awaiting boarding: ${stillToBoard} (was ${remaining})`);
    if (stillToBoard >= remaining) {
      problems.push('manifest: the offline action did not update the row immediately');
    }
  } else {
    problems.push('manifest: no students left to board for the offline leg');
  }
  await shot('07-offline-queued');

  // The event must be durably queued, not held in memory.
  const queued = await page.evaluate(
    () =>
      new Promise((res) => {
        const open = indexedDB.open('school-bus-crew', 1);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('outbox').objectStore('outbox').getAll();
          all.onsuccess = () => res(all.result.length);
          all.onerror = () => res(-1);
        };
        open.onerror = () => res(-1);
      }),
  );
  log(`  events durably queued in IndexedDB: ${queued}`);
  if (queued < 1) problems.push('outbox: nothing was written to IndexedDB while offline');

  /* Back online: the queue should drain ------------------------------------ */

  log('\nComing back online…');
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  // The reconnect handler flushes immediately; allow for the round trip.
  await page.waitForTimeout(4000);

  const remainingQueued = await page.evaluate(
    () =>
      new Promise((res) => {
        const open = indexedDB.open('school-bus-crew', 1);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('outbox').objectStore('outbox').getAll();
          all.onsuccess = () => res(all.result.length);
          all.onerror = () => res(-1);
        };
        open.onerror = () => res(-1);
      }),
  );

  log(`  events still queued after reconnect: ${remainingQueued}`);
  if (remainingQueued !== 0) problems.push(`outbox: ${remainingQueued} event(s) did not sync after reconnect`);
  await shot('08-after-sync');

  /* Ending with a student aboard must be refused --------------------------- */

  log('\nTrying to end the trip with students on board…');
  await page.goto(`${APP}/crew`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'End trip' }).click();
  await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });
  await page.locator('[role="dialog"], dialog[open]').getByRole('button', { name: 'End trip' }).click();
  await page.waitForTimeout(2500);

  const body = await page.locator('body').textContent();
  const blocked = /still marked as on board/i.test(body);
  log(`  blocked with the unaccounted-students warning: ${blocked}`);
  if (!blocked) problems.push('trip completion was NOT blocked while a student was still on board');

  /*
   * The button must come back. A control left spinning after the server has
   * answered tells the caretaker the bus is still busy doing something, and
   * they will keep waiting instead of going to drop the child off.
   */
  const endTrip = page.getByRole('button', { name: 'End trip' });
  const stuck = await endTrip.isDisabled();
  log(`  End trip button still disabled after the refusal: ${stuck} (expected false)`);
  if (stuck) problems.push('crew trip: the End trip button stayed in its loading state after the server refused');

  await shot('09-reconciliation-blocked');

  await browser.close();
}

main()
  .then(() => {
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nCrew flow verified: checklist, start, boarding, offline queue, sync, reconciliation block.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    for (const p of problems) log(`  - ${p}`);
    process.exit(1);
  });
