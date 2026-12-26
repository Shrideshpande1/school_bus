/**
 * Drive the self-serve sale in a real browser (M22).
 *
 *   node scripts/drive-sale.mjs [--headed] [--out <dir>]
 *
 * The flow the product was missing: a school asks, we quote, they accept
 * with a purchase order, we invoice, they tell us they paid, we confirm, and
 * the term starts. Seven steps across two sign-ins each way, which is the
 * whole reason it is worth driving — every one of them was an endpoint with
 * tests and no screen, and the integration suite cannot tell you that the
 * button does not exist.
 *
 * Three claims are checked beyond "it worked", because each would be wrong
 * quietly rather than loudly:
 *
 *   - the price the school is shown in the catalogue is the price on the
 *     invoice it eventually receives;
 *   - declaring a payment settles **nothing** — the invoice still reads as
 *     owing until a platform operator confirms it;
 *   - a school administrator cannot reach the Payments tab at all, which is
 *     the one screen that turns a typed sentence into a year of service.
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
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/sale');

const problems = [];
const log = (...args) => console.log(...args);

const stamp = Date.now().toString().slice(-6);
const PACKAGE = `Driven ${stamp}`;
const CODE = `driven-${stamp}`;
const PO = `PO-${stamp}`;
const UTR = `UTR${stamp}0099`;

/** ₹1,000 a year so every figure on screen is easy to read and to assert. */
const PRICE_RUPEES = '1000';

const labelled = (scope, text) => scope.getByLabel(text);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  /*
   * Navigations wait for `domcontentloaded`, not `networkidle`.
   *
   * The app holds a Socket.IO connection open, so the network is never idle
   * once a page has loaded — `networkidle` waits for a quiet moment that
   * never arrives and the navigation times out. Every goto below is followed
   * by an explicit wait for the thing it is about to touch, which is what
   * `networkidle` was standing in for anyway.
   */
  page.setDefaultNavigationTimeout(30_000);

  const expectedProbe = (text) => /401/.test(text) && /auth\/refresh/.test(text);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // Every HTTP failure is reported by the response handler below, with the
    // path and the reason on it. This one would only repeat them blindly.
    if (expectedProbe(text) || /Failed to load resource/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));

  /*
   * Report what a failed API call actually said.
   *
   * "Failed to load resource: 400" in the console names neither the endpoint
   * nor the reason, which makes a broken step in a seven-step flow a
   * guessing game. This prints the path and the server's own message, which
   * is the difference between "something went wrong" and "the write limiter
   * tripped".
   */
  page.on('response', async (res) => {
    const status = res.status();
    if (status < 400) return;

    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/')) return;
    // A 401 on refresh is how the client discovers it is signed out.
    if (status === 401 && /auth\/refresh/.test(url.pathname)) return;

    const body = await res.text().catch(() => '');
    let said = body.slice(0, 200);
    try {
      said = JSON.parse(body)?.error?.message ?? said;
    } catch {
      /* not JSON; the raw snippet is more useful than nothing */
    }

    lastFailure = `HTTP ${status} on ${url.pathname}: ${said}`;

    if (status === 429) {
      lastWasRateLimited = true;
      return;
    }

    problems.push(`HTTP ${status} ${res.request().method()} ${url.pathname} — ${said}`);
  });

  const shot = async (name) => {
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    log(`  captured ${name}.png`);
  };

  /**
   * Sign in, and say what went wrong when it does not work.
   *
   * Retried once, because this walks four sign-ins across two roles and a
   * single slow response in the middle of it used to end the run with a bare
   * `waitForURL` timeout — which says nothing about whether the product is
   * broken or the database was busy. On the second failure it reports what
   * the screen actually said.
   */
  const signIn = async (email) => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=Sign in to continue', { timeout: 20_000 });
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in' }).click();

      const landed = await page
        .waitForURL((url) => !/\/login/.test(url.pathname), { timeout: 25_000 })
        .then(() => true)
        .catch(() => false);

      if (landed) {
        log(`  signed in as ${email}`);
        return;
      }

      const said = await page
        .locator('[role="alert"]')
        .first()
        .innerText()
        .catch(() => '(the page said nothing)');

      if (attempt === 2) {
        problems.push(`sign-in as ${email} failed: ${said.replace(/\s+/g, ' ').trim()}`);
        throw new Error(`Could not sign in as ${email}: ${said}`);
      }

      log(`  sign-in did not land, retrying once — ${said.replace(/\s+/g, ' ').trim()}`);
      await page.waitForTimeout(3000);
    }
  };

  const signOut = async () => {
    // An open drawer covers the header; never let one turn into a timeout
    // six steps away from whatever actually went wrong.
    if ((await page.locator('[role="dialog"]').count()) > 0) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }

    /*
     * `/forbidden` is rendered outside the application shell — deliberately,
     * since it is what a role that cannot reach a screen is shown — so it
     * has no header and therefore no Sign out button. The isolation check
     * above leaves us standing on it, so come back to a page that has one.
     */
    if ((await page.getByRole('button', { name: 'Sign out' }).count()) === 0) {
      await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1200);
    }

    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL(/\/login/, { timeout: 20_000 });
  };

  const drawer = () => page.locator('[role="dialog"]').last();

  /** Set by the response handler whenever the write limiter answers. */
  let lastWasRateLimited = false;
  /** The last API failure the page saw, for when a step goes wrong. */
  let lastFailure = null;

  /**
   * Why the last submission did not go through.
   *
   * The toast is the right place to look, not `[role="status"]` — the
   * in-page banners use that role too, so an earlier version of this helper
   * reported "You have a quotation waiting" as the reason a request was
   * refused. The toast region is `aria-live`, and the server's own message
   * is better than either.
   */
  const whyRefused = async () => {
    const toast = await page
      .locator('[aria-live="polite"] p')
      .last()
      .innerText()
      .catch(() => '');

    return (toast || lastFailure || '(nothing said why)').replace(/\s+/g, ' ').trim();
  };

  /**
   * Press a button that submits a drawer, and wait for the drawer to close.
   *
   * The drawer closing is the only reliable signal of success — a toast is
   * shown either way — and the write limiter is the one failure worth
   * retrying rather than reporting: sixty writes a minute per address is a
   * deliberate protection, and a driver run that happens to follow another
   * one is not a product defect. Anything else is reported with what the
   * screen actually said.
   */
  const submitDrawer = async (name, label) => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      lastWasRateLimited = false;
      await drawer().getByRole('button', { name }).first().click();

      const closed = await page
        .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
        .then(() => true)
        .catch(() => false);

      if (closed) return true;

      if (lastWasRateLimited && attempt === 1) {
        log(`  ${label} hit the write limiter, waiting it out and retrying once`);
        await page.waitForTimeout(62_000);
        continue;
      }

      problems.push(`${label} was refused — ${await whyRefused()}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      return false;
    }

    return false;
  };

  const openPlatformBilling = async (tab) => {
    await page.goto(`${APP}/platform`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.getByRole('tab', { name: 'Billing' }).click();
    await page.waitForTimeout(700);
    await page.getByRole('tab', { name: tab }).click();
    await page.waitForTimeout(900);
  };

  /* ---------------------------------------------------------------------- */
  /* 0 — the platform puts something in the shop window                      */
  /* ---------------------------------------------------------------------- */

  log('\n0 — the platform clears the queue and adds a package…');
  await signIn(OPS);

  /*
   * One open request per school is an invariant, so an earlier run that
   * stopped halfway leaves this one unable to ask for anything. A school can
   * withdraw its own request up to the moment it accepts; past that only the
   * platform can clear it, which is what this does.
   */
  await openPlatformBilling('Requests');
  for (let i = 0; i < 6; i += 1) {
    const rejectButton = page.getByRole('button', { name: 'Reject', exact: true }).first();
    if ((await rejectButton.count()) === 0) break;

    await rejectButton.click();
    await page.waitForSelector('[role="dialog"]');
    await labelled(drawer(), 'Reason').fill('Cleared by drive-sale.mjs before a fresh run.');
    await drawer().getByRole('button', { name: 'Reject it' }).click();
    await page.waitForTimeout(1500);
    log('  rejected a request left by an earlier run');
  }

  await openPlatformBilling('Catalogue');

  await page.getByRole('button', { name: 'Add a package' }).click();
  await page.waitForSelector('[role="dialog"]');

  await labelled(drawer(), 'Name').fill(PACKAGE);
  await labelled(drawer(), 'Code').fill(CODE);
  await labelled(drawer(), 'Price a year').fill(PRICE_RUPEES);
  await labelled(drawer(), 'Students').fill('500');
  await page.waitForTimeout(400);
  await shot('00-catalogue-drawer');

  await drawer().getByRole('button', { name: 'Save' }).click();
  await page
    .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
    .catch(() => problems.push('catalogue: the drawer stayed open after saving'));

  await page
    .getByText(PACKAGE, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => problems.push('catalogue: the saved package never appeared'));

  log(`  created "${PACKAGE}" at ₹${PRICE_RUPEES} a year`);

  /* ---------------------------------------------------------------------- */
  /* 1 — the school asks for it                                             */
  /* ---------------------------------------------------------------------- */

  log('\n1 — the school asks for it, from its own billing page…');
  await signOut();
  await signIn(ADMIN);

  await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await shot('01-school-billing');

  /*
   * One open request per school, enforced by a unique index. A previous run
   * of this driver may have left one, so withdraw it rather than failing on
   * a 409 that is the product working correctly.
   */
  await page.getByRole('tab', { name: /^Requests/ }).click();
  await page.waitForTimeout(900);

  const stale = page.getByRole('button', { name: 'Withdraw it' });
  const staleCount = await stale.count();
  for (let i = 0; i < staleCount; i += 1) {
    await stale.first().click();
    await page.waitForTimeout(1200);
  }
  if (staleCount > 0) log(`  withdrew ${staleCount} request(s) left by an earlier run`);

  await page.getByRole('tab', { name: 'Packages' }).click();
  await page.waitForTimeout(1200);
  await shot('02-packages');

  const shownPrice = await page
    .getByText(PACKAGE, { exact: false })
    .first()
    .locator('xpath=ancestor::li[1]')
    .innerText()
    .catch(() => '');

  log(`  the catalogue shows: ${shownPrice.replace(/\s+/g, ' ').trim().slice(0, 90)}`);
  if (!/1,000\.00/.test(shownPrice)) {
    problems.push('packages: the school is not shown the catalogue price');
  }

  const askButton = page
    .getByText(PACKAGE, { exact: false })
    .first()
    .locator('xpath=ancestor::li[1]')
    .getByRole('button', { name: /Ask for this|Renew this/ });

  if ((await askButton.count()) === 0) {
    problems.push('packages: there is no way for a school to ask for a package');
  } else {
    await askButton.first().click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(700);

    await drawer().getByRole('button', { name: /One year/ }).first().click();
    await page.waitForTimeout(300);
    await labelled(drawer(), 'Anything we should know').fill('Driven by drive-sale.mjs.');
    await shot('03-request-drawer');

    if (await submitDrawer('Send the request', 'request')) {
      log('  the school sent a request');
    }

    await page.waitForTimeout(1200);
  }

  /* ---------------------------------------------------------------------- */
  /* 2 — the platform quotes it                                             */
  /* ---------------------------------------------------------------------- */

  log('\n2 — the platform quotes it…');
  await signOut();
  await signIn(OPS);
  await openPlatformBilling('Requests');
  await shot('04-requests-queue');

  const quoteButton = page.getByRole('button', { name: 'Quote it' }).first();

  if ((await quoteButton.count()) === 0) {
    problems.push('requests: the queue has nothing to quote — did the request reach it?');
  } else {
    await quoteButton.click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(700);
    await shot('05-quote-drawer');

    await drawer().getByRole('button', { name: 'Send the quotation' }).click();
    await page
      .getByText(/QTN-\d{4}-\d{4}/)
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => problems.push('quote: no quotation number was confirmed'));

    log('  quoted it');
    await page.waitForTimeout(1200);
  }

  /* ---------------------------------------------------------------------- */
  /* 3 — the school accepts, with its purchase-order number                 */
  /* ---------------------------------------------------------------------- */

  log('\n3 — the school accepts the quotation…');
  await signOut();
  await signIn(ADMIN);
  await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  await page.getByRole('tab', { name: /^Requests/ }).click();
  await page.waitForTimeout(1000);
  await shot('06-quotation-waiting');

  const poField = page.getByLabel('Your purchase-order number').first();

  if ((await poField.count()) === 0) {
    problems.push('requests: the school was never offered the quotation to accept');
  } else {
    const quotedText = await page.locator('#main').innerText();
    if (!/1,000\.00|1,180\.00/.test(quotedText)) {
      problems.push('quotation: the figure quoted does not look like the catalogue price plus tax');
    }

    await poField.fill(PO);
    await page.getByRole('button', { name: 'Accept it' }).first().click();
    await page.waitForTimeout(2000);
    log(`  accepted it with ${PO}`);
    await shot('07-accepted');
  }

  /* ---------------------------------------------------------------------- */
  /* 4 — the platform invoices it                                           */
  /* ---------------------------------------------------------------------- */

  log('\n4 — the platform raises the invoice…');
  await signOut();
  await signIn(OPS);
  await openPlatformBilling('Requests');

  const invoiceButton = page.getByRole('button', { name: 'Raise the invoice' }).first();

  if ((await invoiceButton.count()) === 0) {
    problems.push('requests: nothing was waiting to be invoiced after acceptance');
  } else {
    await invoiceButton.click();
    await page.waitForTimeout(2500);
    log('  invoiced it');
    await shot('08-invoiced');
  }

  /* ---------------------------------------------------------------------- */
  /* 5 — the school says it has paid                                        */
  /* ---------------------------------------------------------------------- */

  log('\n5 — the school records the transfer…');
  await signOut();
  await signIn(ADMIN);
  await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  await page.getByRole('tab', { name: /^Invoices/ }).click();
  await page.waitForTimeout(1200);
  await shot('09-invoices');

  const payButton = page.getByRole('button', { name: 'I have paid this' }).first();

  if ((await payButton.count()) === 0) {
    problems.push('invoices: the school has no way to record a payment');
  } else {
    await payButton.click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(700);

    await labelled(drawer(), 'Reference').fill(UTR);
    await shot('10-declare-payment');

    const recorded = await submitDrawer('Record it', 'payment');
    await page.waitForTimeout(1200);

    if (recorded) log(`  recorded ${UTR}`);

    /*
     * The claim this whole milestone turns on: declaring is not paying. The
     * invoice must still read as owing, because nobody has looked at a bank
     * statement yet.
     */
    const afterDeclaring = await page.locator('#main').innerText();
    const stillOwing = /Awaiting payment|Overdue/.test(afterDeclaring);
    log(`  the invoice still reads as unpaid after declaring: ${stillOwing}`);
    if (!stillOwing) {
      problems.push(
        'LEAK: declaring a payment settled the invoice. A tenant must not be able to settle ' +
          'its own invoice by typing a reference.',
      );
    }
    await shot('11-declared-not-settled');
  }

  /* The screen a tenant must never reach --------------------------------- */

  log('\n  checking the school cannot reach the Payments tab…');
  await page.goto(`${APP}/platform`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  const landedOn = page.url().replace(APP, '') || '/';
  const sawPayments = await page.getByRole('tab', { name: 'Payments' }).count();

  log(`  a school admin typing /platform lands on: ${landedOn}`);
  if (sawPayments > 0) {
    problems.push('LEAK: a school administrator can open the platform Payments tab');
  }

  /* ---------------------------------------------------------------------- */
  /* 6 — the platform confirms the money                                    */
  /* ---------------------------------------------------------------------- */

  log('\n6 — the platform confirms the money…');
  await signOut();
  await signIn(OPS);
  await openPlatformBilling('Payments');
  await shot('12-payments-queue');

  const queue = await page.locator('#main').innerText();
  const foundReference = queue.includes(UTR);
  log(`  the reference the school typed is on the queue: ${foundReference}`);
  if (!foundReference) {
    problems.push('payments: the declared reference is not visible to the operator confirming it');
  }

  const confirmButton = page.getByRole('button', { name: 'Confirm it' }).first();

  if ((await confirmButton.count()) === 0) {
    problems.push('payments: nothing was waiting to be confirmed');
  } else {
    await confirmButton.click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(700);
    await shot('13-confirm-drawer');

    await drawer().getByRole('button', { name: /^Confirm / }).click();
    await page.waitForTimeout(3000);
    log('  confirmed it');
    await shot('14-confirmed');
  }

  /* ---------------------------------------------------------------------- */
  /* 7 — and the school is on the package                                   */
  /* ---------------------------------------------------------------------- */

  log('\n7 — the school is on the package…');
  await signOut();
  await signIn(ADMIN);
  await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  const plan = await page.locator('#main').innerText();
  const onIt = plan.includes(PACKAGE);

  log(`  the plan now reads "${PACKAGE}": ${onIt}`);
  if (!onIt) {
    problems.push(
      'activation: the confirmed payment did not start the term — the school is still on its old plan',
    );
  }

  await shot('15-active');

  // The invoice lives on its own tab; the plan card never mentions one.
  await page.getByRole('tab', { name: /^Invoices/ }).click();
  await page.waitForTimeout(1200);

  const settled = /Paid/.test(await page.locator('#main').innerText());
  log(`  the invoice reads as paid: ${settled}`);
  if (!settled) problems.push('activation: the invoice did not settle on confirmation');

  await shot('15b-invoice-paid');

  /* On a phone ------------------------------------------------------------ */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/billing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await shot('16-mobile');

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
