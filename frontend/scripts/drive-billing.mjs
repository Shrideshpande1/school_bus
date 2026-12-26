/**
 * Drive billing in a real browser (M11).
 *
 *   node scripts/drive-billing.mjs [--headed] [--out <dir>]
 *
 * The sale, end to end: the platform creates a package, puts a school on it,
 * and the school's own billing page shows the plan, the seat counts and the
 * invoice. Two claims are checked on the way, because both would be wrong
 * quietly rather than loudly:
 *
 *   - the discounted three-year price the drawer shows is the one the
 *     subscription is actually sold at;
 *   - a school cannot see the platform's billing plane at all.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const OPS = 'ops@platform.test';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/billing');

const problems = [];
const log = (...args) => console.log(...args);

const stamp = Date.now().toString().slice(-6);
const PACKAGE = `Standard ${stamp}`;
const CODE = `standard-${stamp}`;
const PO = `PO-${stamp}`;

const labelled = (scope, text) => scope.getByLabel(text);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);

  const expectedProbe = (text) => /401/.test(text) && /auth\/refresh/.test(text);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (expectedProbe(text) || /Failed to load resource.*(401|403)/.test(text)) return;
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

  const drawer = () => page.locator('[role="dialog"]').last();

  /* The catalogue ---------------------------------------------------------- */

  log('\nThe platform builds a package…');
  await signIn(OPS);
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  await page.getByRole('tab', { name: 'Billing' }).click();
  await page.waitForTimeout(800);
  await shot('01-billing-tab');

  await page.getByRole('tab', { name: 'Catalogue' }).click();
  await page.waitForTimeout(600);

  await page.getByRole('button', { name: 'Add a package' }).click();
  await page.waitForSelector('[role="dialog"]');

  await labelled(drawer(), 'Name').fill(PACKAGE);
  await labelled(drawer(), 'Code').fill(CODE);
  await labelled(drawer(), 'Price a year').fill('1200');
  await drawer().getByLabel('Three years', { exact: true }).check();
  await page.waitForTimeout(400);

  /*
   * The arithmetic, on screen. 3 × ₹1,200 less 10% is ₹3,240 — if the drawer
   * and the server disagree, a school is quoted one number and sold another.
   */
  const shown = await drawer().getByText('₹3,240.00', { exact: false }).count();
  log(`  the drawer prices a three-year term at ₹3,240: ${shown > 0}`);
  if (shown === 0) problems.push('package drawer: the discounted three-year price is not shown');

  await labelled(drawer(), 'Students').fill('40');
  await drawer().getByLabel('Live tracking').check();
  await shot('02-package-drawer');

  await drawer().getByRole('button', { name: 'Save' }).click();
  await page
    .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
    .catch(() => problems.push('package drawer: it stayed open after saving'));

  await page
    .getByText(PACKAGE, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => problems.push('catalogue: the saved package never appeared'));

  log(`  created "${PACKAGE}"`);
  await shot('03-catalogue');

  /* Selling it ------------------------------------------------------------- */

  log('\nSelling it to a school…');

  /*
   * `SA-19`, `SA-20`. This is the part that had no screen: the endpoints
   * existed, the tests passed, and nothing in the product could reach them.
   * Driving it is what makes the row true, so the driver walks the whole
   * sale rather than logging that it cannot.
   */
  await page.getByRole('tab', { name: 'Schools' }).click();
  await page.waitForTimeout(1200);

  const sellButton = page.getByRole('button', { name: /^Billing for / }).first();

  if ((await sellButton.count()) === 0) {
    problems.push('schools: no billing action on a school row');
  } else {
    await sellButton.click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(1000);
    await shot('04-sell-drawer');

    await labelled(drawer(), 'Package').selectOption({ label: PACKAGE });
    await page.waitForTimeout(1200);

    // The term buttons are priced by the server, not recomputed on screen.
    const threeYear = drawer().getByRole('button', { name: /Three years/ }).first();
    if ((await threeYear.count()) === 0) {
      problems.push('sell drawer: the server did not price any term');
    } else {
      const priced = await threeYear.textContent();
      log(`  the server prices the three-year term: ${(priced ?? '').replace(/\s+/g, ' ').trim()}`);
      if (!/3,240/.test(priced ?? '')) {
        problems.push('sell drawer: the server price is not the catalogue price');
      }

      await threeYear.click();
      await page.waitForTimeout(400);
      await shot('05-term-chosen');

      await drawer().getByRole('button', { name: 'Sell it' }).click();
      await page
        .getByText('is on', { exact: false })
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 })
        .catch(() => problems.push('sell drawer: the sale produced no confirmation'));

      log('  sold the package to the school');
      await page.waitForTimeout(1500);
      await shot('06-sold');

      /* The quotation, and the purchase order that comes back. */
      await drawer().getByRole('tab', { name: 'Quotation' }).click();
      await page.waitForTimeout(600);

      await drawer().getByRole('button', { name: 'Raise a quotation' }).click();
      await page
        .getByText(/QTN-\d{4}-\d{4}/)
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 })
        .catch(() => problems.push('quotation: none appeared after raising one'));

      log('  raised a quotation');

      await labelled(drawer(), 'Their purchase-order number').first().fill(PO);
      await drawer().getByRole('button', { name: 'Accepted' }).first().click();
      await page
        .getByText(`PO ${PO}`, { exact: false })
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 })
        .catch(() => problems.push('quotation: the purchase-order number was not recorded'));

      log(`  recorded purchase order ${PO}`);
      await shot('07-quotation-accepted');

      /* And the invoice that carries it. */
      await drawer().getByRole('tab', { name: 'Invoice' }).click();
      await page.waitForTimeout(800);

      await drawer().getByRole('button', { name: 'Raise the invoice' }).click();
      await page.waitForTimeout(2000);
      await shot('08-invoiced');
      log('  raised the invoice');
    }

    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  }

  await page.getByRole('tab', { name: 'Subscriptions' }).click();
  await page.waitForTimeout(800);
  await shot('09-subscriptions');

  /* The school's own page --------------------------------------------------- */

  log('\nThe school opens its billing page…');
  await signOut();
  await signIn(ADMIN);
  await page.goto(`${APP}/billing`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const navLabel = await page.locator('nav [aria-current="page"]').first().textContent();
  log(`  screen: ${(navLabel ?? '').trim()}`);
  if (!/billing/i.test(navLabel ?? '')) problems.push('billing: the nav item is not current');

  /*
   * With nothing sold to this school the page must say so plainly rather
   * than erroring — "no subscription" is the normal state of every school
   * that existed before billing shipped.
   */
  const usable = await page.locator('#main').innerText();
  const saysSomething = usable.trim().length > 40;
  log(`  the page renders with no package sold: ${saysSomething}`);
  if (!saysSomething) problems.push('billing: the page is blank when nothing has been sold');

  const showsUsage = /Students/i.test(usable);
  log(`  seat counts are shown: ${showsUsage}`);
  if (!showsUsage) problems.push('billing: the usage card is missing');
  await shot('10-school-billing');

  /* The isolation ---------------------------------------------------------- */

  log('\nChecking a school cannot reach the platform plane…');

  /*
   * Through the router, not through `fetch`. An in-page fetch cannot carry
   * the access token — it lives in memory by design — so it answers 401 for
   * everybody and proves nothing about who is asking. What a person would
   * actually do is type the URL, and a school administrator typing it must
   * be stopped.
   */
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const landedOn = page.url().replace(APP, '') || '/';
  const sawBillingTab = await page.getByRole('tab', { name: 'Billing' }).count();

  log(`  a school admin typing /platform lands on: ${landedOn}`);
  log(`  sees the platform billing tab: ${sawBillingTab > 0}`);

  if (sawBillingTab > 0) {
    problems.push('LEAK: a school administrator can open the platform billing tab');
  }

  /* On a phone -------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/billing`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot('11-mobile');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('billing: the page scrolls horizontally at 390px');

  await browser.close();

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
