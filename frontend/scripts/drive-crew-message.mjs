/**
 * Drive crew-to-parent contact in a real browser (M20).
 *
 *   node scripts/drive-crew-message.mjs [--headed] [--out <dir>]
 *
 * A caretaker on a running trip tells that run's parents the bus is late, and
 * a parent signs in and reads it. That round trip is the feature; everything
 * else is a form.
 *
 * It needs a trip in progress, so it makes one the way the product does:
 * `npm run seed:trip -- --start` before this script. The driver reports
 * whether it found one rather than failing obscurely.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const CARETAKER = 'sneha.jadhav@xyzschool.test';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PARENT = 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/crew-message');

const problems = [];
const log = (...args) => console.log(...args);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);

  const expectedProbe = (text) => /401/.test(text) && /auth\/refresh/.test(text);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (expectedProbe(text) || /Failed to load resource.*401/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  const shot = async (name) => {
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    log(`  captured ${name}.png`);
  };

  const signIn = async (email) => {
    await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => !/\/login/.test(url.pathname), { timeout: 15_000 });
    log(`  signed in as ${email}`);
  };

  const signOut = async () => {
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL(/\/login/, { timeout: 15_000 });
  };

  /* The crew ---------------------------------------------------------------- */

  log('\nThe caretaker opens the message screen…');
  await signIn(CARETAKER);
  await page.goto(`${APP}/crew/message`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await shot('01-crew-message');

  const noTrip = await page.getByText('No trip running', { exact: false }).count();

  if (noTrip > 0) {
    log('  no trip is running — run `npm run seed:trip -- --start` first');
    problems.push('crew message: no trip in progress, so the round trip could not be driven');
    await browser.close();
    report();
    return;
  }

  /*
   * The design claim worth checking: this is a screen of taps, not a form.
   * If sending needs typing, the thing it was built for has not been built.
   */
  const kindButtons = await page.getByRole('button', { name: /Running late|Stuck in traffic/ }).count();
  log(`  the reasons are tap targets: ${kindButtons > 0}`);
  if (kindButtons === 0) problems.push('crew message: no tappable reason buttons');

  await page.getByRole('button', { name: 'Running late' }).click();
  await page.getByRole('button', { name: '20m', exact: true }).click();
  await page.getByLabel('Anything to add').fill('Held at the level crossing.');
  await shot('02-composed');

  const sendButton = page.getByRole('button', { name: 'Send', exact: true });
  await sendButton.click();

  await page
    .getByText('Already sent', { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 20_000 })
    .catch(() => problems.push('crew message: the message was sent but never appeared as sent'));

  log('  sent a lateness message to this run’s parents');
  await shot('03-sent');

  /* The office sees it ------------------------------------------------------ */

  log('\nThe office reads what the crew told families…');
  await signOut();
  await signIn(ADMIN);
  await page.setViewportSize({ width: 1360, height: 900 });

  /*
   * Through the screen, not through `fetch`. The first version of this check
   * read the access token out of localStorage — where it deliberately is not,
   * because `api/client.js` keeps it in memory — and reported a 401 that said
   * nothing at all about the product.
   */
  await page.goto(`${APP}/trips`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const tripRow = page.getByText('BUS-001', { exact: false }).first();

  if ((await tripRow.count()) === 0) {
    problems.push('trips: the running trip is not listed for the office');
  } else {
    await tripRow.click();
    await page.waitForTimeout(1800);

    const onDetail = await page.getByText('What the crew told people', { exact: false }).count();
    log(`  the office sees it on the trip: ${onDetail > 0}`);
    if (onDetail === 0) problems.push('trip detail: what the crew told families is not shown');
    await shot('04-office-trip');
  }

  /* The parent -------------------------------------------------------------- */

  log('\nThe parent reads it…');
  await signOut();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(PARENT);
  await page.goto(`${APP}/family/notifications`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const told = await page.getByText('running late', { exact: false }).count();
  log(`  the parent was told: ${told > 0}`);
  if (told === 0) problems.push('parent: the crew message did not arrive in their updates');
  await shot('05-parent-told');

  /* No phone numbers anywhere ---------------------------------------------- */

  const text = await page.locator('#main').innerText();
  const hasNumber = /\+?\d{10}/.test(text.replace(/\s/g, ''));
  log(`  no phone number on the parent's screen: ${!hasNumber}`);
  if (hasNumber) problems.push('CA-08: a phone number is visible on the parent screen');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('crew message: the page scrolls horizontally at 390px');

  await browser.close();
  report();
}

function report() {
  log(`\nScreenshots in ${outDir}`);
  if (problems.length === 0) {
    log('\nNo problems found.');
    return;
  }

  log(`\n${problems.length} problem(s):`);
  for (const problem of problems) log(`  - ${problem}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
