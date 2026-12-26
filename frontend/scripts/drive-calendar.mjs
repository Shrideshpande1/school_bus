/**
 * Drive the calendar in a real browser.
 *
 *   node scripts/drive-calendar.mjs [--headed] [--out <dir>]
 *
 * M17 is the first feature whose two halves are read by different people, so
 * driving one of them proves nothing. This walks the whole round trip: the
 * office declares a holiday, adds an event and publishes a class's week, and
 * then a parent signs in and is shown all three on their own screen.
 *
 * That round trip is the thing a build cannot check. Every piece of it
 * existed and passed its tests while the screens were unreachable, because
 * nothing imported them.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const TEACHER = 'sharma@xyzschool.test';
const PARENT = 'deshpande@example.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/calendar');

const problems = [];
const log = (...args) => console.log(...args);

/**
 * `Field` paints a `*` into the label of a required control, and Playwright
 * matches a label by its text — so an exact match on "Date" finds nothing
 * while `Date*` is what is actually there. Substring matching is enough here
 * because no two labels on these forms share a prefix.
 */
const labelled = (scope, text) => scope.getByLabel(text);

/** Unique per run, so a second run does not collide with the first one's rows. */
const stamp = Date.now().toString().slice(-6);
const HOLIDAY = `Founders Day ${stamp}`;
const EVENT = `Annual day ${stamp}`;

/** A date far enough out that it is never in the past, in `YYYY-MM-DD`. */
const soon = (daysFromNow) =>
  new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();

  // Short, so a selector that matches nothing reports in seconds rather than
  // stalling the run for half a minute per step.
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

  /* The office ------------------------------------------------------------- */

  log('\nThe office opens the calendar…');
  await signIn(ADMIN);
  await page.goto(`${APP}/calendar`, { waitUntil: 'networkidle' });

  const heading = await page.locator('nav [aria-current="page"]').first().textContent();
  log(`  screen: ${(heading ?? '').trim()}`);
  if (!/calendar/i.test(heading ?? '')) problems.push('calendar: the nav item is not current');
  await shot('01-calendar-timetables');

  /* Declare a holiday ------------------------------------------------------ */

  log('\nDeclaring a holiday…');
  await page.getByRole('tab', { name: 'Holidays' }).click();
  await page.getByRole('button', { name: 'Declare a holiday' }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 5000 });

  await labelled(drawer(), 'Name').fill(HOLIDAY);
  await labelled(drawer(), 'Date').fill(soon(21));
  await shot('02-holiday-drawer');

  await drawer().getByRole('button', { name: 'Declare' }).click();
  await page.waitForSelector(`text=${HOLIDAY}`, { timeout: 10_000 }).catch(() => {
    problems.push('holiday: declared but never appeared in the list');
  });
  log(`  declared "${HOLIDAY}"`);
  await shot('03-holidays');

  /* Add an event ----------------------------------------------------------- */

  log('\nAdding an event…');
  await page.getByRole('tab', { name: 'Events' }).click();
  await page.getByRole('button', { name: 'Add an event' }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 5000 });

  await labelled(drawer(), 'Title').fill(EVENT);
  await labelled(drawer(), 'Date').fill(soon(14));
  await labelled(drawer(), 'Venue').fill('School ground');

  // The conditional field: the transport note only exists once it is ticked.
  const noteBefore = await drawer().getByLabel('What changes').isVisible().catch(() => false);
  await drawer().getByLabel('Transport changes that day').check();
  await page.waitForTimeout(200);
  const noteAfter = await drawer().getByLabel('What changes').isVisible().catch(() => false);

  log(`  transport note hidden until ticked: ${!noteBefore}`);
  log(`  transport note shown once ticked: ${noteAfter}`);
  if (noteBefore) problems.push('event form: the transport note is shown before it applies');
  if (!noteAfter) problems.push('event form: the transport note never appears');

  await drawer().getByLabel('What changes').fill('Buses leave at 13:00.');
  await shot('04-event-drawer');

  await drawer().getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForSelector(`text=${EVENT}`, { timeout: 10_000 }).catch(() => {
    problems.push('event: added but never appeared in the list');
  });
  log(`  added "${EVENT}"`);
  await shot('05-events');

  /* Publish a timetable ---------------------------------------------------- */

  log('\nPublishing a timetable…');
  await page.getByRole('tab', { name: 'Timetables' }).click();
  await page.getByRole('button', { name: 'Publish a timetable' }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 5000 });

  const classSelect = labelled(drawer(), 'Class');
  const classValues = await classSelect.locator('option').evaluateAll((options) =>
    options.map((o) => o.value).filter(Boolean),
  );

  if (classValues.length === 0) {
    problems.push('timetable form: no classes to publish for');
  } else {
    await classSelect.selectOption(classValues[0]);
    await drawer().getByLabel('From').first().fill('08:00');
    await drawer().getByLabel('To').first().fill('08:40');
    await drawer().getByLabel('Subject').first().fill('Mathematics');

    // A second period, to prove the row editor adds one. Waiting for the row
    // itself rather than for a fixed moment: the first version slept 200ms
    // and failed about one run in three on a machine with other work on it.
    await drawer().getByRole('button', { name: 'Add a period' }).click();
    await drawer()
      .getByLabel('From')
      .nth(1)
      .waitFor({ state: 'visible', timeout: 10_000 })
      .catch(() => problems.push('timetable form: "Add a period" added no row'));

    await drawer().getByLabel('From').nth(1).fill('08:45');
    await drawer().getByLabel('To').nth(1).fill('09:25');
    await drawer().getByLabel('Subject').nth(1).fill('Marathi');
    await shot('06-timetable-drawer');

    await drawer().getByRole('button', { name: 'Publish' }).click();

    /*
     * Wait for the drawer to go before looking at the list behind it. Checking
     * for the subject straight after the click raced the drawer's own closing
     * animation and reported a publication that had in fact worked.
     */
    await page
      .waitForSelector('[role="dialog"]', { state: 'detached', timeout: 15_000 })
      .catch(() => problems.push('timetable: the drawer never closed, so the publish failed'));

    /*
     * `visible=true` is not belt and braces. `TimetableGrid` renders the week
     * twice — a day-by-day list for narrow screens and a grid for wide ones,
     * with CSS hiding one of them — so the first match in document order is
     * the one this viewport is not showing, and waiting for it to become
     * visible waits forever. Filtering first asks the question the check is
     * actually for: can anybody see it.
     */
    await page
      .getByText('Mathematics', { exact: true })
      .locator('visible=true')
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 })
      .catch(() => problems.push('timetable: published but never appeared'));
    log('  published a two-period Monday');
    await shot('07-timetables');
  }

  /* The teacher ------------------------------------------------------------ */

  log('\nThe teacher opens the same screen…');
  await signOut();
  await signIn(TEACHER);
  await page.goto(`${APP}/calendar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  const teacherTabs = await page.getByRole('tab').allTextContents();
  log(`  tabs: ${teacherTabs.join(', ') || '(none)'}`);
  await shot('08-teacher-calendar');

  /* The parent ------------------------------------------------------------- */

  log('\nThe parent opens their calendar…');
  await signOut();
  await signIn(PARENT);
  await page.goto(`${APP}/family/calendar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot('09-parent-timetable');

  await page.getByRole('tab', { name: 'Events' }).click();
  await page.waitForTimeout(400);
  const seesEvent = await page.locator(`text=${EVENT}`).count();
  log(`  the parent sees the event: ${seesEvent > 0}`);
  if (seesEvent === 0) problems.push('parent calendar: the event the office added is not shown');
  await shot('10-parent-events');

  await page.getByRole('tab', { name: 'Holidays' }).click();
  await page.waitForTimeout(400);
  const seesHoliday = await page.locator(`text=${HOLIDAY}`).count();
  log(`  the parent sees the holiday: ${seesHoliday > 0}`);
  if (seesHoliday === 0) problems.push('parent calendar: the holiday the office declared is not shown');
  await shot('11-parent-holidays');

  /* On a phone ------------------------------------------------------------- */

  log('\nChecking the phone layout…');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/family/calendar`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot('12-parent-mobile');

  const scrollsSideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  log(`  horizontal scroll at 390px: ${scrollsSideways}`);
  if (scrollsSideways) problems.push('parent calendar: the page scrolls horizontally at 390px');

  await browser.close();

  /* Report ----------------------------------------------------------------- */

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
