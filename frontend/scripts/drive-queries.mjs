/**
 * Drive queries and complaints in a real browser (M18).
 *
 *   node scripts/drive-queries.mjs [--headed] [--out <dir>]
 *
 * The round trip, because the feature only exists if it completes: a parent
 * raises a complaint, the office finds it in the queue and answers it, and
 * the parent is shown the answer. Along the way it checks the two things that
 * would be quietly wrong rather than loudly broken — that an internal staff
 * note never reaches the parent, and that a safety complaint cannot be
 * resolved without saying what was decided.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PARENT = 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/queries');

const problems = [];
const log = (...args) => console.log(...args);

const stamp = Date.now().toString().slice(-6);
const SUBJECT = `The bus did not come ${stamp}`;
const SAFETY = `He was not at the stop ${stamp}`;
const INTERNAL = `Internal note ${stamp} — spoke to the driver`;
const REPLY = `We have spoken to the driver ${stamp}.`;

/** `Field` paints a `*` into a required label, so match on the text, not exactly. */
const labelled = (scope, text) => scope.getByLabel(text);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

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

  const drawer = () => page.locator('[role="dialog"]').last();

  /**
   * Write a message and send it.
   *
   * The send button is disabled while the box is empty, and the list behind
   * the thread reloads after every message — so a reload landing between the
   * fill and the click can clear the box and leave the button disabled. This
   * waits on the button's own state rather than on a guessed interval.
   */
  const sendMessage = async (text, buttonName) => {
    const box = labelled(drawer(), 'Reply');
    const button = drawer().getByRole('button', { name: buttonName });

    await box.fill(text);
    await button.waitFor({ state: 'visible' });

    if (await button.isDisabled()) await box.fill(text);
    await button.click();
  };

  /* The parent raises two ------------------------------------------------- */

  log('\nThe parent raises a complaint…');
  await signIn(PARENT);
  await page.goto(`${APP}/family/queries`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot('01-parent-empty');

  const raise = async ({ subject, category, body }) => {
    await page.getByRole('button', { name: 'Raise something' }).click();
    await page.waitForSelector('[role="dialog"]');

    await labelled(drawer(), 'What is it about?').selectOption(category);
    await labelled(drawer(), 'Subject').fill(subject);
    await labelled(drawer(), 'What happened').fill(body);
    return drawer();
  };

  const form = await raise({
    subject: SUBJECT,
    category: 'DELAY',
    body: 'We waited at the stop from 07:20 and nothing arrived.',
  });
  await shot('02-raise-drawer');

  await form.getByRole('button', { name: 'Send' }).click();
  await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 15_000 });
  await page
    .getByText(SUBJECT, { exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => problems.push('parent: the complaint was sent but never appeared in their list'));
  log(`  raised "${SUBJECT}"`);
  await shot('03-parent-list');

  // A safety one, to check the warning and the resolution-note rule.
  log('\nThe parent raises a safety complaint…');
  const safetyForm = await raise({
    subject: SAFETY,
    category: 'CHILD_SAFETY',
    body: 'The app said he was dropped off at 15:42 and he was not there.',
  });

  const warned = await safetyForm
    .getByText('safety matter', { exact: false })
    .isVisible()
    .catch(() => false);
  log(`  safety categories warn the parent: ${warned}`);
  if (!warned) problems.push('raise form: a safety category gives the parent no warning');
  await shot('04-safety-warning');

  await safetyForm.getByRole('button', { name: 'Send' }).click();
  await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 15_000 });

  /* The office answers ----------------------------------------------------- */

  log('\nThe office opens the queue…');
  await signOut();
  await signIn(ADMIN);
  await page.goto(`${APP}/queries`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  const navLabel = await page.locator('nav [aria-current="page"]').first().textContent();
  log(`  screen: ${(navLabel ?? '').trim()}`);
  if (!/quer/i.test(navLabel ?? '')) problems.push('queries: the nav item is not current');

  const inQueue = await page.getByText(SUBJECT, { exact: true }).count();
  log(`  the parent's complaint is in the queue: ${inQueue > 0}`);
  if (inQueue === 0) problems.push('queue: the complaint the parent raised is not in it');
  await shot('05-office-queue');

  /* An internal note must not reach the parent ----------------------------- */

  log('\nThe office adds an internal note and a reply…');
  await page.getByText(SUBJECT, { exact: true }).first().click();
  await page.waitForSelector('[role="dialog"]');
  await shot('06-office-thread');

  await labelled(drawer(), 'Reply').fill(INTERNAL);
  await drawer().getByLabel('Internal note').check();
  await drawer().getByRole('button', { name: 'Add note' }).click();
  await page
    .getByText(INTERNAL, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => problems.push('office: the internal note was not added'));

  await sendMessage(REPLY, 'Send');
  await page
    .getByText(REPLY, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => problems.push('office: the reply was not added'));
  log('  note and reply added');
  await shot('07-office-replied');

  /* A safety complaint needs a note to resolve ----------------------------- */

  log('\nThe office tries to close the safety one…');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  await page.getByText(SAFETY, { exact: true }).first().click();
  await page.waitForSelector('[role="dialog"]');

  await labelled(drawer(), 'Move to').selectOption('RESOLVED');
  await page.waitForTimeout(300);

  const applyDisabled = await drawer().getByRole('button', { name: 'Apply' }).isDisabled();
  log(`  "Apply" is blocked until a note is written: ${applyDisabled}`);
  if (!applyDisabled) {
    problems.push('safety: a safety complaint could be resolved with no note');
  }
  await shot('08-safety-needs-note');

  await labelled(drawer(), 'What was decided').fill('Driver re-briefed; a stop supervisor added.');
  await page.waitForTimeout(300);
  await drawer().getByRole('button', { name: 'Apply' }).click();
  await page.waitForTimeout(1200);
  log('  resolved with a note');
  await shot('09-safety-resolved');

  /* Back to the parent ----------------------------------------------------- */

  log('\nThe parent reads the reply…');
  await page.keyboard.press('Escape');
  await signOut();
  await signIn(PARENT);
  await page.goto(`${APP}/family/queries`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  await page.getByText(SUBJECT, { exact: true }).first().click();
  await page.waitForSelector('[role="dialog"]');
  await page.waitForTimeout(600);

  const sees = await page.getByText(REPLY, { exact: false }).count();
  const leaked = await page.getByText(INTERNAL, { exact: false }).count();

  log(`  the parent sees the school's reply: ${sees > 0}`);
  log(`  the internal note stayed internal: ${leaked === 0}`);
  if (sees === 0) problems.push('parent: the school replied and the parent cannot see it');
  if (leaked > 0) problems.push('LEAK: the internal staff note is visible to the parent');
  await shot('10-parent-reply');

  /* On a phone ------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/family/queries`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot('11-parent-mobile');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('parent queries: the page scrolls horizontally at 390px');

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
