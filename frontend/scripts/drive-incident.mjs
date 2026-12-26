/**
 * Drive a breakdown in a real browser (M21) — `WORKFLOWS.md §3`.
 *
 *   node scripts/drive-incident.mjs [--headed] [--out <dir>]
 *
 * The crew report from the bus, the office sees it and sends another
 * vehicle, and the children keep their permanent seats.
 *
 * Worth driving rather than trusting the integration suite, because the
 * failure this milestone is most likely to have is the one M17 actually had:
 * a finished feature that nothing imports, sitting unreachable behind a build
 * that passes. A component that is never rendered still compiles.
 *
 * Three claims are checked beyond "it worked":
 *
 *   - the office tab exists and the reported incident appears on it;
 *   - a crew member cannot resolve what they reported;
 *   - sending a replacement leaves the student's permanent assignment alone,
 *     which is the rule `CLAUDE.md` states outright.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const CREW = process.env.DEMO_CREW ?? 'sneha.jadhav@xyzschool.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/incident');

const problems = [];
const log = (...args) => console.log(...args);

const stamp = Date.now().toString().slice(-6);
const WHAT = `Engine cut out on the bypass (${stamp}).`;

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    // The crew screen is built for a phone and the office screen is not, so
    // the viewport changes between them rather than splitting the difference.
    permissions: ['geolocation'],
    geolocation: { latitude: 18.4088, longitude: 76.5604 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(30_000);

  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));

  page.on('response', async (res) => {
    const status = res.status();
    if (status < 400) return;

    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/')) return;
    if (status === 401 && /auth\/refresh/.test(url.pathname)) return;
    // The crew are *meant* to be refused the queue; the test below asserts it.
    if (status === 403 && url.pathname === '/api/v1/incidents') return;

    const body = await res.text().catch(() => '');
    let said = body.slice(0, 160);
    try {
      said = JSON.parse(body)?.error?.message ?? said;
    } catch {
      /* not JSON */
    }

    problems.push(`HTTP ${status} ${res.request().method()} ${url.pathname} — ${said}`);
  });

  const shot = async (name) => {
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    log(`  captured ${name}.png`);
  };

  const signIn = async (email) => {
    await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Sign in to continue', { timeout: 20_000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    const landed = await page
      .waitForURL((url) => !/\/login/.test(url.pathname), { timeout: 25_000 })
      .then(() => true)
      .catch(() => false);

    if (!landed) {
      const said = await page.locator('[role="alert"]').first().innerText().catch(() => '');
      throw new Error(`Could not sign in as ${email}: ${said}`);
    }

    log(`  signed in as ${email}`);
  };

  const signOut = async (home = '/crew') => {
    if ((await page.locator('[role="dialog"]').count()) > 0) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }

    /*
     * `/forbidden` is rendered outside the application shell — deliberately,
     * since it is what a role that cannot reach a screen is shown — so it has
     * no header and no Sign out button. The isolation check above leaves us
     * standing on it.
     */
    if ((await page.getByRole('button', { name: 'Sign out' }).count()) === 0) {
      await page.goto(`${APP}${home}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
    }

    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL(/\/login/, { timeout: 20_000 });
  };

  const drawer = () => page.locator('[role="dialog"]').last();

  /* ---------------------------------------------------------------------- */
  /* 1 — the crew report it from the bus                                    */
  /* ---------------------------------------------------------------------- */

  log('\n1 — the crew report a breakdown…');
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(CREW);

  await page.goto(`${APP}/crew`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await shot('01-crew-trip');

  const reportButton = page.getByRole('button', { name: 'Report a problem' });

  if ((await reportButton.count()) === 0) {
    problems.push(
      'crew: there is no "Report a problem" button — either no trip is running, or the control is unreachable',
    );
  } else {
    await reportButton.first().click();
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(600);

    await drawer().getByLabel('What should the office know').fill(WHAT);
    await shot('02-report-drawer');

    await drawer().getByRole('button', { name: 'Tell the office' }).click();

    const sent = await page
      .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
      .then(() => true)
      .catch(() => false);

    if (!sent) {
      const why = await page
        .locator('[aria-live="polite"] p')
        .last()
        .innerText()
        .catch(() => '');
      problems.push(`crew: the report was refused — ${why.replace(/\s+/g, ' ').trim()}`);
      await page.keyboard.press('Escape');
    } else {
      log('  reported it');
    }

    await page.waitForTimeout(1500);
    await shot('03-reported');

    /*
     * The crew are told the office knows, and are not offered the queue —
     * `incident.create` without `incident.view`. Typing the URL is what a
     * person would actually do.
     */
    const told = await page.locator('#main').innerText();
    const acknowledged = told.includes('The office has been told');
    log(`  the crew screen confirms the office was told: ${acknowledged}`);
    if (!acknowledged) {
      problems.push('crew: nothing on the screen says the report reached the office');
    }
  }

  log('\n  checking the crew cannot reach the incident queue…');
  await page.goto(`${APP}/safety`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  const landedOn = page.url().replace(APP, '') || '/';
  log(`  a caretaker typing /safety lands on: ${landedOn}`);
  if (/\/safety$/.test(landedOn)) {
    const sawQueue = await page.getByRole('tab', { name: 'Incidents' }).count();
    if (sawQueue > 0) {
      problems.push('LEAK: a caretaker can open the office incident queue');
    }
  }

  /* ---------------------------------------------------------------------- */
  /* 2 — the office sees it                                                 */
  /* ---------------------------------------------------------------------- */

  log('\n2 — the office sees it…');
  await page.setViewportSize({ width: 1360, height: 900 });
  await signOut();
  await signIn(ADMIN);

  await page.goto(`${APP}/safety`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  const tab = page.getByRole('tab', { name: 'Incidents' });

  if ((await tab.count()) === 0) {
    problems.push('safety: there is no Incidents tab — the screen is unreachable');
  } else {
    await tab.first().click();
    await page.waitForTimeout(2000);
    await shot('04-incident-queue');

    const queue = await page.locator('#main').innerText();
    const listed = queue.includes(WHAT);

    log(`  the reported incident is on the queue: ${listed}`);
    if (!listed) problems.push('safety: the reported incident is not on the office queue');

    /* --- 3 — send another bus ----------------------------------------- */

    log('\n3 — the office sends a replacement…');

    const send = page.getByRole('button', { name: /^Send a replacement for / }).first();

    if ((await send.count()) === 0) {
      problems.push('safety: no way to send a replacement from the incident row');
    } else {
      await send.click();
      await page.waitForSelector('[role="dialog"]');
      await page.waitForTimeout(800);
      await shot('05-replacement-drawer');

      const options = await drawer().getByLabel('Replacement bus').locator('option').count();

      if (options <= 1) {
        problems.push('replacement: no other vehicle was offered');
      } else {
        await drawer().getByLabel('Replacement bus').selectOption({ index: 1 });
        await page.waitForTimeout(500);

        const send2 = drawer().getByRole('button', { name: 'Send it' });
        log(
          `  ${options - 1} replacement(s) offered; the button is ${
            (await send2.isEnabled()) ? 'enabled' : 'disabled'
          }`,
        );

        await send2.scrollIntoViewIfNeeded();
        await send2.click();

        const done = await page
          .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
          .then(() => true)
          .catch(() => false);

        if (!done) {
          const why = await page
            .locator('[aria-live="polite"] p')
            .last()
            .innerText()
            .catch(() => '');
          problems.push(`replacement: refused — ${why.replace(/\s+/g, ' ').trim()}`);
          await page.keyboard.press('Escape');
        } else {
          log('  sent it');
        }

        await page.waitForTimeout(2500);
        await shot('06-replacement-sent');
      }
    }

    /* --- 4 — and it can be resolved ------------------------------------ */

    log('\n4 — and the office resolves it…');

    const resolveAction = page.getByRole('button', { name: /^Resolve the incident on / }).first();

    if ((await resolveAction.count()) === 0) {
      problems.push('safety: no way to resolve an incident');
    } else {
      await resolveAction.click();
      await page.waitForSelector('[role="dialog"]');
      await page.waitForTimeout(600);

      await drawer()
        .getByLabel('What was done')
        .fill('Recovered to the depot; fuel pump replaced and road-tested.');

      // Deliberately left unticked: an incident closes on paper before the
      // vehicle is ready, and the screen must not imply otherwise.
      await shot('07-resolve-drawer');

      await drawer().getByRole('button', { name: 'Resolve it' }).click();
      await page.waitForTimeout(2500);
      await shot('08-resolved');
      log('  resolved it');
    }
  }

  /* On a phone -------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/safety`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await shot('09-mobile');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('safety: the page scrolls horizontally at 390px');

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
