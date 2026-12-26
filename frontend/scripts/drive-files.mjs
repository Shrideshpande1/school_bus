/**
 * Drive files and documents in a real browser (M19).
 *
 *   node scripts/drive-files.mjs [--headed] [--out <dir>]
 *
 * The round trip: the office attaches a document to a bus and sees it
 * counted among the ones due to lapse, shares a circular with every parent,
 * and a parent signs in and can download it.
 *
 * It also checks the refusal that matters, from the browser rather than from
 * a test: a staff-only file must not appear on a parent's screen.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PARENT = 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/files');

const problems = [];
const log = (...args) => console.log(...args);

const stamp = Date.now().toString().slice(-6);
const CIRCULAR = `Fee circular ${stamp}`;
const PRIVATE = `Internal note ${stamp}`;
const DOCUMENT = `Insurance ${stamp}`;

/** A real PDF, so the server's type and extension checks are exercised. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

const labelled = (scope, text) => scope.getByLabel(text);

const soon = (days) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function main() {
  await mkdir(outDir, { recursive: true });

  // Playwright uploads from disk, so the fixture has to exist as a file.
  const pdfPath = resolve(outDir, 'fixture.pdf');
  await writeFile(pdfPath, PDF);

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    acceptDownloads: true,
  });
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

  const drawer = () => page.locator('[role="dialog"]').last();

  /* A document on a bus --------------------------------------------------- */

  log('\nThe office attaches a document to a bus…');
  await signIn(ADMIN);
  await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const docsButton = page.getByRole('button', { name: /^Documents for / }).first();
  if ((await docsButton.count()) === 0) {
    problems.push('buses: no documents action on a bus row');
  } else {
    await docsButton.click();
    await page.waitForSelector('[role="dialog"]');
    await shot('01-bus-documents-empty');

    await drawer().getByRole('button', { name: /^Add/ }).first().click();
    await page.waitForTimeout(600);

    await drawer().locator('input[type="file"]').setInputFiles(pdfPath);
    await labelled(drawer(), 'What is it').fill(DOCUMENT);
    await labelled(drawer(), 'Expires').fill(soon(12));
    await shot('02-upload-drawer');

    await drawer().getByRole('button', { name: 'Upload' }).click();
    await page
      .getByText(DOCUMENT, { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => problems.push('bus documents: the upload never appeared in the list'));
    log(`  uploaded "${DOCUMENT}"`);
    await shot('03-bus-documents');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  /* It should show up as due to lapse -------------------------------------- */

  log('\nThe renewals list…');
  await page.goto(`${APP}/documents`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  const navLabel = await page.locator('nav [aria-current="page"]').first().textContent();
  log(`  screen: ${(navLabel ?? '').trim()}`);
  if (!/document/i.test(navLabel ?? '')) problems.push('documents: the nav item is not current');

  const listed = await page.getByText(DOCUMENT, { exact: false }).count();
  log(`  the document is listed as due: ${listed > 0}`);
  if (listed === 0) problems.push('renewals: a document expiring in 12 days is not listed');
  await shot('04-renewals');

  /* Share a circular, and keep one private --------------------------------- */

  log('\nSharing a circular with every parent…');
  await page.getByRole('tab', { name: /Shared/ }).click();
  await page.waitForTimeout(600);

  const share = async (label, visibility) => {
    await page.getByRole('button', { name: 'Share a file' }).first().click();
    await page.waitForSelector('[role="dialog"]');

    await drawer().locator('input[type="file"]').setInputFiles(pdfPath);
    await labelled(drawer(), 'What is it').fill(label);
    await labelled(drawer(), 'Who can see it').selectOption(visibility);
    await drawer().getByRole('button', { name: 'Upload' }).click();

    await page
      .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 20_000 })
      .catch(() => problems.push(`share: the drawer stayed open after uploading ${label}`));
    await page.waitForTimeout(800);
  };

  await share(CIRCULAR, 'ALL_PARENTS');
  log(`  shared "${CIRCULAR}" with every parent`);

  await share(PRIVATE, 'STAFF');
  log(`  kept "${PRIVATE}" to staff`);
  await shot('05-shared');

  /* The parent ------------------------------------------------------------- */

  log('\nThe parent opens their files…');
  await signOut();
  await signIn(PARENT);
  await page.goto(`${APP}/family/files`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  const seesCircular = await page.getByText(CIRCULAR, { exact: false }).count();
  const seesPrivate = await page.getByText(PRIVATE, { exact: false }).count();

  log(`  the parent sees the circular: ${seesCircular > 0}`);
  log(`  the staff-only file stayed hidden: ${seesPrivate === 0}`);
  if (seesCircular === 0) problems.push('parent files: the shared circular is not listed');
  if (seesPrivate > 0) problems.push('LEAK: a staff-only file is visible to a parent');
  await shot('06-parent-files');

  /* And can actually download it ------------------------------------------- */

  log('\nDownloading it…');
  const downloadButton = page.getByRole('button', { name: /^Download / }).first();

  if ((await downloadButton.count()) === 0) {
    problems.push('parent files: no download action');
  } else {
    const waitForDownload = page.waitForEvent('download', { timeout: 20_000 }).catch(() => null);
    await downloadButton.click();
    const download = await waitForDownload;

    log(`  the file downloaded: ${Boolean(download)}`);
    if (!download) problems.push('parent files: the download never started');
  }
  await shot('07-parent-downloaded');

  /* On a phone ------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/family/files`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot('08-parent-mobile');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('parent files: the page scrolls horizontally at 390px');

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
