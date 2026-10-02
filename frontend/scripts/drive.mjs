/**
 * Drive the running app in a real browser.
 *
 *   node scripts/drive.mjs [--headed] [--out <dir>]
 *
 * Signs in as the seeded school admin and walks the admin screens, screenshotting
 * each one. A build succeeding proves the modules resolve; this proves the
 * screens actually render, which is a different question — a runtime error in a
 * component produces a blank page that builds perfectly.
 *
 * Every console error and failed request is collected and reported at the end,
 * because a screen can look right while quietly 500ing in the background.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots');

const problems = [];
const steps = [];

const log = (...args) => console.log(...args);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();

  /**
   * The app probes for an existing session on load; with no refresh cookie that
   * 401 is the expected answer, not a fault. Everything else is reported.
   */
  const isExpectedSessionProbe = (text) =>
    /401/.test(text) && /auth\/refresh/.test(text);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (isExpectedSessionProbe(text)) return;
    // A bare "Failed to load resource" line has no URL; the response hook covers those.
    if (/Failed to load resource.*401/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('requestfailed', (req) => {
    // Aborted navigations are normal during a redirect.
    if (!/net::ERR_ABORTED/.test(req.failure()?.errorText ?? '')) {
      problems.push(`request failed: ${req.method()} ${req.url()} — ${req.failure()?.errorText}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  /**
   * Screenshot, once the page has actually rendered something.
   *
   * Screens are lazy-loaded, so a shot taken the instant a URL changes catches
   * an empty document. A driver that photographs blank pages and reports
   * success is worse than no driver — it masks exactly the failure it exists to
   * catch, which is how a blank dashboard passed a green run.
   */
  const shot = async (name, { expectContent = true } = {}) => {
    if (expectContent) {
      /*
       * Waits for the *screen*, not the shell. Checking total body text passes
       * on the sidebar alone, which is how a dashboard stuck on its loading
       * spinner photographed as a success.
       */
      await page
        .waitForFunction(
          () => {
            const main = document.querySelector('#main') ?? document.body;
            const stillLoading = /Loading/i.test(main.innerText ?? '');
            return Boolean(main.querySelector('h1')) && !stillLoading;
          },
          { timeout: 15_000 },
        )
        .catch(() => problems.push(`${name}: the screen did not finish rendering`));
    }

    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    steps.push(name);
    log(`  captured ${name}.png`);
  };

  /* Sign in ---------------------------------------------------------------- */

  log('\nSigning in…');
  await page.goto(APP, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
  await shot('01-login');

  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
  log(`  signed in as ${EMAIL}`);
  await shot('02-dashboard');

  /* Walk the admin screens ------------------------------------------------- */

  const screens = [
    ['Buses', '/buses', '03-buses'],
    ['Contractors', '/contractors', '04-contractors'],
    ['Routes & stops', '/routes', '05-routes'],
    ['Students', '/students', '06-students'],
  ];

  for (const [label, path, name] of screens) {
    log(`\nOpening ${label}…`);
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle' });

    // The heading proves the route resolved and the component mounted.
    const heading = await page.getByRole('heading', { level: 1 }).first().textContent();
    log(`  heading: ${heading}`);
    if (!heading?.trim()) problems.push(`${label}: no page heading rendered`);

    await shot(name);
  }

  /* Open the bus form ------------------------------------------------------ */

  log('\nOpening the bus form…');
  await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add bus' }).first().click();
  await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });
  await shot('07-bus-form');

  // The ownership rule: choosing a contractor must reveal the contractor field.
  const form = page.locator('[role="dialog"], dialog[open]');

  const contractorVisibleBefore = await form.getByLabel('Contractor').isVisible().catch(() => false);
  await form.getByLabel('Operated by').selectOption('CONTRACTOR');
  await page.waitForTimeout(200);
  const contractorVisibleAfter = await form.getByLabel('Contractor').isVisible().catch(() => false);

  log(`  contractor field hidden for school-owned: ${!contractorVisibleBefore}`);
  log(`  contractor field shown for contractor-owned: ${contractorVisibleAfter}`);
  if (contractorVisibleBefore) problems.push('bus form: contractor field shown for a school-owned bus');
  if (!contractorVisibleAfter) problems.push('bus form: contractor field missing for a contractor-owned bus');
  await shot('08-bus-form-contractor');

  // Submitting empty must surface validation rather than silently failing.
  await form.getByLabel('Operated by').selectOption('SCHOOL');
  await form.getByLabel('Fleet number').fill('');
  await form.getByRole('button', { name: 'Add bus' }).click();
  await page.waitForTimeout(400);

  const errorCount = await page.locator('[role="dialog"] [role="alert"], dialog[open] [role="alert"]').count();
  log(`  validation messages shown on empty submit: ${errorCount}`);
  if (errorCount === 0) problems.push('bus form: empty submit produced no validation message');
  await shot('09-bus-form-validation');

  /* Mobile ----------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/students`, { waitUntil: 'networkidle' });
  await shot('10-students-mobile');

  const hasHorizontalScroll = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${hasHorizontalScroll}`);
  if (hasHorizontalScroll) problems.push('students: page scrolls horizontally at 390px');

  await browser.close();
}

main()
  .then(() => {
    log(`\n${steps.length} screens captured in ${outDir}`);
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nNo console errors, failed requests or 5xx responses.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    if (problems.length) {
      log('Problems seen before the failure:');
      for (const p of problems) log(`  - ${p}`);
    }
    process.exit(1);
  });
