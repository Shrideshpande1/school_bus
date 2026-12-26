/**
 * Drive the three screens that finished the admin portal.
 *
 *   node scripts/drive-admin-screens.mjs [--headed] [--out <dir>]
 *
 * Trips and People as the school admin, Platform as the operator. A build
 * proves the modules resolve and the unit tests prove the rules hold; neither
 * notices a component that throws on mount, which renders as a blank page that
 * builds and tests perfectly.
 *
 * Every tab is actually clicked, because a tab strip that renders is not the
 * same as a tab strip whose panels load.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const OPS = process.env.DEMO_OPS_EMAIL ?? 'ops@platform.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/admin-screens');


/**
 * What screen are we on?
 *
 * The page heading used to answer this, until the list screens lost theirs —
 * they only repeated the navigation item directly above them. The active nav
 * item is the better signal anyway: it proves the route resolved *and* that
 * the chrome agrees with it. Falls back to a heading for the screens that
 * still carry one (the password gate, a crew screen, a record detail).
 */
async function screenLabel(page) {
  // Scoped to the navigation: the profile chip is a NavLink too, and on
  // `/profile` it is also `aria-current`, which made the "screen" read as the
  // signed-in user's name.
  for (const selector of ['nav [aria-current="page"]', '[aria-current="page"]', 'h1']) {
    const el = page.locator(selector).first();
    if ((await el.count()) > 0) return ((await el.textContent()) ?? '').trim();
  }
  return '';
}

const problems = [];
const steps = [];
const log = (...args) => console.log(...args);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();

  const isExpectedSessionProbe = (text) => /401/.test(text) && /auth\/refresh/.test(text);

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (isExpectedSessionProbe(text)) return;
    if (/Failed to load resource.*401/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.url()}`);
    // A 403 on a screen the role is supposed to see means the gate is wrong.
    if (res.status() === 403 && res.url().includes('/api/')) {
      problems.push(`HTTP 403: ${res.url()}`);
    }
  });

  /** Screenshot once the screen itself has rendered, not merely the shell. */
  const shot = async (name) => {
    await page
      .waitForFunction(
        () => {
          const main = document.querySelector('#main') ?? document.body;
          const text = main.innerText ?? '';
          return text.trim().length > 40 && !/Loading/i.test(text);
        },
        { timeout: 15_000 },
      )
      .catch(() => problems.push(`${name}: the screen did not finish rendering`));

    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    steps.push(name);
    log(`  captured ${name}.png`);
  };

  const signIn = async (email) => {
    await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
    log(`  signed in as ${email}`);
  };

  const signOut = async () => {
    await page.goto(`${APP}/profile`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /sign out/i }).first().click();
    await page.waitForURL(/\/login/, { timeout: 15_000 });
  };

  /** Click a tab and wait for its panel to have content. */
  const openTab = async (label) => {
    await page.getByRole('tab', { name: new RegExp(`^${label}`, 'i') }).click();
    await page.waitForTimeout(600);

    const panel = page.locator('[role="tabpanel"]');
    const text = (await panel.innerText().catch(() => '')) ?? '';
    if (text.trim().length === 0) problems.push(`${label}: the tab panel rendered empty`);
    return text;
  };

  /* Trips ---------------------------------------------------------------- */

  log('\nSigning in as the school admin…');
  await signIn(ADMIN);

  log('\nOpening Trips…');
  await page.goto(`${APP}/trips`, { waitUntil: 'networkidle' });
  const tripsScreen = await screenLabel(page);
  log(`  screen: ${tripsScreen}`);
  if (!/trip/i.test(tripsScreen)) problems.push('trips: unexpected screen');
  await shot('01-trips');

  // The list is seeded with today's trips; opening one proves the detail view.
  const firstTrip = page.locator('#main table tbody tr, #main ul li').first();
  if ((await firstTrip.count()) > 0) {
    await firstTrip.click();
    await page.waitForTimeout(800);
    const detail = await page.locator('#main').innerText();
    log(`  trip detail shows a manifest: ${/manifest|student/i.test(detail)}`);
    await shot('02-trip-detail');
  } else {
    problems.push('trips: no trips listed for today — run `npm run seed:trip` first');
  }

  /* People --------------------------------------------------------------- */

  log('\nOpening People…');
  await page.goto(`${APP}/people`, { waitUntil: 'networkidle' });
  await shot('03-people-drivers');

  for (const [tab, name] of [
    ['Caretakers', '04-people-caretakers'],
    ['Teachers', '05-people-teachers'],
    ['Classes', '06-people-classes'],
    ['Parents', '07-people-parents'],
  ]) {
    log(`  tab: ${tab}`);
    const text = await openTab(tab);
    if (/no .* yet/i.test(text)) log(`    (empty: ${tab})`);
    await shot(name);
  }

  // The parent tab is the one that must never show another school's family.
  const parentsText = await page.locator('[role="tabpanel"]').innerText();
  log(`  parents listed: ${/\bno parent accounts\b/i.test(parentsText) ? 'none' : 'yes'}`);

  log('\nOpening the driver form…');
  await openTab('Drivers');
  await page.getByRole('button', { name: /add driver/i }).first().click();
  await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });

  const form = page.locator('[role="dialog"], dialog[open]');

  // The employment rule: choosing a contractor must reveal the contractor field.
  const before = await form.getByLabel('Contractor').isVisible().catch(() => false);
  await form.getByLabel('Employed by').selectOption('CONTRACTOR');
  await page.waitForTimeout(200);
  const after = await form.getByLabel('Contractor').isVisible().catch(() => false);

  log(`  contractor field hidden for school-employed: ${!before}`);
  log(`  contractor field shown for contractor-employed: ${after}`);
  if (before) problems.push('driver form: contractor field shown for a school-employed driver');
  if (!after) problems.push('driver form: contractor field missing for a contractor-employed driver');
  await page.screenshot({ path: resolve(outDir, '08-driver-form.png'), fullPage: true });
  steps.push('08-driver-form');

  // Submitting empty must surface validation rather than failing silently.
  await form.getByLabel('First name').fill('');
  await form.getByRole('button', { name: /^add driver$/i }).click();
  await page.waitForTimeout(400);
  const errors = await page.locator('[role="dialog"] [role="alert"], dialog[open] [role="alert"]').count();
  log(`  validation messages on empty submit: ${errors}`);
  if (errors === 0) problems.push('driver form: empty submit produced no validation message');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  /* Platform ------------------------------------------------------------- */

  log('\nConfirming the school admin cannot reach Platform…');
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  const forbidden = page.url().includes('/forbidden');
  log(`  redirected away from /platform: ${forbidden}`);
  if (!forbidden) problems.push('platform: a school admin was not redirected away');

  await signOut();

  log('\nSigning in as the platform operator…');
  await signIn(OPS);

  log('\nOpening Platform…');
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  await shot('09-platform-overview');

  for (const [tab, name] of [
    ['Schools', '10-platform-schools'],
    ['Errors', '11-platform-errors'],
    ['Security', '12-platform-security'],
    ['Audit', '13-platform-audit'],
  ]) {
    log(`  tab: ${tab}`);
    await openTab(tab);
    await shot(name);
  }

  // The security tab is the reason this screen exists: the cross-tenant probe
  // made by the test suite and by any real attempt must be visible here.
  await openTab('Security');
  const securityText = await page.locator('[role="tabpanel"]').innerText();
  log(`  security events listed: ${!/nothing attempted/i.test(securityText)}`);

  /* The school switcher ---------------------------------------------------- */

  log('\nChecking the school switcher…');
  // With no school chosen, the tenant-scoped groups must not be offered: every
  // one of them would answer "this endpoint requires a school".
  const navBefore = await page.locator('header nav').innerText();
  log(`  tenant screens hidden before choosing a school: ${!/Buses/.test(navBefore)}`);
  if (/Buses/.test(navBefore)) problems.push('platform: tenant screens offered with no school chosen');

  const switcher = page.getByLabel('Act in a school');
  const schoolOption = (await switcher.locator('option').allTextContents()).find(
    (t) => !/platform only/i.test(t),
  );
  log(`  schools offered: ${schoolOption ?? 'none'}`);
  if (!schoolOption) problems.push('platform: the switcher listed no schools');

  await switcher.selectOption({ label: schoolOption });
  await page.waitForTimeout(1200);

  const navAfter = await page.locator('header nav').innerText();
  log(`  tenant screens offered after choosing one: ${/Buses/.test(navAfter)}`);
  if (!/Buses/.test(navAfter)) problems.push('platform: tenant screens still hidden after choosing a school');
  await shot('15-platform-in-tenant');

  // And the operator can now actually load a school-scoped screen.
  await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
  await shot('16-operator-buses');
  const busesText = await page.locator('#main').innerText();
  if (/requires a school/i.test(busesText)) {
    problems.push('platform: a school-scoped screen still refused the operator');
  }

  /* Mobile --------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  await shot('14-platform-mobile');

  const horizontal = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${horizontal}`);
  if (horizontal) problems.push('platform: the page scrolls horizontally at 390px');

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
    log('\nNo console errors, 403s on permitted screens, or 5xx responses.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    if (problems.length) {
      log('Problems seen before the failure:');
      for (const p of problems) log(`  - ${p}`);
    }
    process.exit(1);
  });
