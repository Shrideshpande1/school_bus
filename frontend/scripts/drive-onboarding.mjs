/**
 * Drive the onboarding path end to end, in a real browser.
 *
 *   node scripts/drive-onboarding.mjs [--headed] [--out <dir>]
 *
 * The question this answers is the one a fresh deployment asks: can a platform
 * operator create a school, can that school's administrator sign in, and can
 * they create a parent who can then sign in and see their own child?
 *
 * Every account made here starts on a temporary password, so the run also
 * proves the forced change actually gates the application rather than merely
 * redirecting — it checks that a gated session is refused by the *API*, not
 * just that a screen appeared.
 *
 * It creates real records, and a fresh school each run so it can be run twice.
 * `npm run seed` resets the demo tenant but leaves other schools alone, so these
 * accumulate — `npm run seed -- --fresh` drops the database and clears them.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const API = process.env.API_URL ?? 'http://localhost:5000/api/v1';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const OPS = process.env.DEMO_OPS_EMAIL ?? 'ops@platform.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/onboarding');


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

/** Unique per run, so the script can be run twice without colliding. */
const stamp = Date.now().toString(36).slice(-6);
const SCHOOL_NAME = `Driver Test School ${stamp}`;
const SCHOOL_SLUG = `driver-test-${stamp}`;
const HEAD_EMAIL = `head.${stamp}@driver.test`;
const PARENT_EMAIL = `parent.${stamp}@driver.test`;

const CHOSEN_PASSWORD = 'Monsoon-Ledger-4417';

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
    if (/Failed to load resource.*(401|403)/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  const shot = async (name) => {
    await page
      .waitForFunction(
        () => {
          const main = document.querySelector('#main') ?? document.body;
          return (main.innerText ?? '').trim().length > 40;
        },
        { timeout: 15_000 },
      )
      .catch(() => problems.push(`${name}: the screen did not finish rendering`));
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true });
    steps.push(name);
    log(`  captured ${name}.png`);
  };

  const signIn = async (email, password) => {
    await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
  };

  const signOut = async () => {
    await page.evaluate(() => window.localStorage.clear());
    await page.goto(`${APP}/profile`, { waitUntil: 'networkidle' });
    const button = page.getByRole('button', { name: /sign out/i }).first();
    if (await button.count()) {
      await button.click();
      await page.waitForURL(/\/login/, { timeout: 15_000 });
    }
  };

  /** Read the one-time password out of the dialog that shows it. */
  const temporaryPasswordFromDialog = async () => {
    await page.waitForSelector('dialog[open] code', { timeout: 10_000 });
    const value = (await page.locator('[role="dialog"] code, dialog[open] code').first().innerText()).trim();
    await page.getByRole('button', { name: /passed this on/i }).click();
    await page.waitForTimeout(400);
    return value;
  };

  /* 1. A platform operator creates a school ------------------------------- */

  log('\n1. Creating a school as the platform operator…');
  await signIn(OPS, PASSWORD);
  await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /^Schools/i }).click();
  await page.waitForTimeout(500);

  await page.getByRole('button', { name: /add school/i }).first().click();
  await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });

  const form = page.locator('[role="dialog"], dialog[open]');
  await form.getByLabel('School name').fill(SCHOOL_NAME);

  // The slug should have been filled from the name without anyone typing it.
  const suggested = await form.getByLabel('Short name').inputValue();
  log(`  slug suggested from the name: ${suggested || '(none)'}`);
  if (!suggested) problems.push('school form: the short name was not suggested from the name');
  await form.getByLabel('Short name').fill(SCHOOL_SLUG);

  await form.getByLabel('City').fill('Latur');
  await form.getByLabel('First name').fill('Meera');
  await form.getByLabel('Last name').fill('Joshi');
  await form.getByLabel('Email').fill(HEAD_EMAIL);
  await shot('01-school-form');

  await form.getByRole('button', { name: /create school/i }).click();

  const headPassword = await temporaryPasswordFromDialog();
  log(`  school created, administrator password issued (${headPassword.length} characters)`);
  if (headPassword.length !== 14) problems.push('school form: no temporary password was shown');
  await shot('02-schools-list');

  const listed = await page.locator('#main').innerText();
  if (!listed.includes(SCHOOL_NAME)) problems.push('schools: the new school is not in the list');

  await signOut();

  /* 2. The new administrator must change their password ------------------- */

  log('\n2. Signing in as the new administrator…');
  await signIn(HEAD_EMAIL, headPassword);

  const gatedHeading = await page.getByRole('heading', { level: 1 }).first().textContent();
  log(`  landed on: ${gatedHeading}`);
  if (!/choose your password/i.test(gatedHeading ?? '')) {
    problems.push('onboarding: the new administrator was not asked to change their password');
  }
  await shot('03-forced-password-change');

  /*
   * The screen is not the protection. Sign in from Node to get a real access
   * token for the gated account, and confirm the API refuses it with
   * PASSWORD_CHANGE_REQUIRED specifically.
   *
   * Asking from the page would prove nothing: the browser holds the token in a
   * module variable, so a `fetch` from there carries only the cookie and earns
   * a plain 401 — which looks like a pass and tests nothing.
   */
  const tokenRes = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: HEAD_EMAIL, password: headPassword }),
  });
  const gatedToken = (await tokenRes.json())?.data?.accessToken;

  const gatedCall = await fetch(`${API}/buses`, {
    headers: { Authorization: `Bearer ${gatedToken}` },
  });
  const gatedBody = await gatedCall.json();

  log(`  API refuses the gated token: HTTP ${gatedCall.status} ${gatedBody?.error?.code ?? ''}`);
  if (gatedBody?.error?.code !== 'PASSWORD_CHANGE_REQUIRED') {
    problems.push(
      `onboarding: a gated token reached /buses (HTTP ${gatedCall.status}, ${gatedBody?.error?.code})`,
    );
  }

  /*
   * A full reload is the most likely thing a new user does here, and it is the
   * case that broke: `refresh` refused a PENDING_INVITE account and revoked the
   * whole token family, so reloading signed them out permanently.
   */
  await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const stillGated = await page.getByRole('heading', { level: 1 }).first().textContent();
  log(`  after reloading on /buses: ${stillGated}`);
  if (!/choose your password/i.test(stillGated ?? '')) {
    problems.push(`onboarding: a reload escaped the password gate (landed on "${stillGated}")`);
  }

  await page.locator('input[name="currentPassword"]').fill(headPassword);
  await page.locator('input[name="newPassword"]').fill(CHOSEN_PASSWORD);
  await page.locator('input[name="confirmPassword"]').fill(CHOSEN_PASSWORD);
  await page.getByRole('button', { name: /save and continue/i }).click();

  /*
   * Changing a password ends every session here, by design, so the expected
   * landing place is the login screen — not the dashboard. Signing back in with
   * the password they just chose is what proves the change actually took.
   */
  await page.waitForURL(/\/login/, { timeout: 15_000 });
  log('  signed out after the change, as designed');

  // The temporary password must no longer work.
  const stale = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: HEAD_EMAIL, password: headPassword }),
  });
  log(`  the temporary password now fails: ${stale.status === 401}`);
  if (stale.status !== 401) problems.push('onboarding: the temporary password still works');

  await signIn(HEAD_EMAIL, CHOSEN_PASSWORD);
  await page.waitForTimeout(1000);

  // Past the gate the admin lands on the dashboard, which carries no heading
  // of its own — the navigation says where you are.
  const afterChange = await screenLabel(page);
  log(`  signed in with the new password: ${afterChange}`);
  if (/choose your password/i.test(afterChange)) {
    problems.push('onboarding: the gate did not clear after the password was changed');
  }
  await shot('04-admin-dashboard');

  /* 3. That administrator creates a parent -------------------------------- */

  log('\n3. Creating a parent account…');
  await page.goto(`${APP}/people`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /^Parents/i }).click();
  await page.waitForTimeout(600);

  await page.getByRole('button', { name: /add parent/i }).first().click();
  await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });

  const parentForm = page.locator('[role="dialog"], dialog[open]');
  await parentForm.getByLabel('First name').fill('Nisha');
  await parentForm.getByLabel('Last name').fill('Rao');
  await parentForm.getByLabel('Email').fill(PARENT_EMAIL);

  // A brand-new school has no students yet, so there is nothing to link —
  // which is exactly the unlinked-parent case the list is meant to surface.
  await shot('05-parent-form');
  await parentForm.getByRole('button', { name: /create account/i }).click();

  const parentPassword = await temporaryPasswordFromDialog();
  log(`  parent created, password issued (${parentPassword.length} characters)`);
  if (parentPassword.length !== 14) problems.push('parent form: no temporary password was shown');

  await page.waitForTimeout(600);
  const parentsText = await page.locator('[role="tabpanel"]').innerText();
  log(`  listed with no children linked: ${/no children linked/i.test(parentsText)}`);
  if (!/no children linked/i.test(parentsText)) {
    problems.push('parents: an unlinked parent was not flagged');
  }
  await shot('06-parents-list');

  await signOut();

  /* 4. The parent signs in and is gated too ------------------------------- */

  log('\n4. Signing in as the parent…');
  await signIn(PARENT_EMAIL, parentPassword);

  const parentHeading = await screenLabel(page);
  log(`  landed on: ${parentHeading}`);
  if (!/choose your password/i.test(parentHeading ?? '')) {
    problems.push('onboarding: the new parent was not asked to change their password');
  }

  await page.locator('input[name="currentPassword"]').fill(parentPassword);
  await page.locator('input[name="newPassword"]').fill(CHOSEN_PASSWORD);
  await page.locator('input[name="confirmPassword"]').fill(CHOSEN_PASSWORD);
  await page.getByRole('button', { name: /save and continue/i }).click();

  await page.waitForURL(/\/login/, { timeout: 15_000 });
  await signIn(PARENT_EMAIL, CHOSEN_PASSWORD);
  await page.waitForTimeout(1000);

  const parentLanded = await screenLabel(page);
  log(`  signed in with the new password: ${parentLanded}`);
  if (/choose your password/i.test(parentLanded ?? '')) {
    problems.push('onboarding: the parent gate did not clear');
  }
  await shot('07-parent-signed-in');

  /*
   * And the tenancy boundary still holds for an account made this way: a parent
   * at the brand-new school must not see the seeded school's children.
   */
  const parentToken = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: PARENT_EMAIL, password: CHOSEN_PASSWORD }),
  })
    .then((r) => r.json())
    .then((j) => j?.data?.accessToken);

  const childrenRes = await fetch(`${API}/me/children`, {
    headers: { Authorization: `Bearer ${parentToken}` },
  });
  const childrenBody = await childrenRes.text();

  log(`  their own children: HTTP ${childrenRes.status}, ${childrenBody.length} bytes`);
  if (childrenRes.status !== 200) {
    problems.push(`tenancy: the new parent could not read their own children (${childrenRes.status})`);
  }
  // Names from the seeded tenant must not appear in a different school's payload.
  if (/Deshpande|Bhosale|Kulkarni/.test(childrenBody)) {
    problems.push('tenancy: a parent at the new school received the seeded school’s children');
  }

  await browser.close();
}

main()
  .then(() => {
    log(`\n${steps.length} screens captured in ${outDir}`);
    log(`\nCreated: ${SCHOOL_NAME} · ${HEAD_EMAIL} · ${PARENT_EMAIL}`);
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nOnboarding verified: school created, both accounts gated, both cleared.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    if (problems.length) {
      log('Problems seen before the failure:');
      for (const p of problems) log(`  - ${p}`);
    }
    process.exit(1);
  });
