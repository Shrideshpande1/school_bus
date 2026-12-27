/**
 * Drive the manual.
 *
 *   node scripts/drive-manual.mjs
 *
 * The manual is prose and charts, with no API behind it, so a unit test can
 * prove the content is well formed and the links resolve and still tell you
 * nothing about whether anybody can reach it. That is what this checks: the
 * icon is in all three shells, the rail carries the item, the charts draw, and
 * the deep link from the Trips readiness panel lands on question seven already
 * open — which is the one path somebody stuck on creating a trip will take.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const OUT = resolve('screenshots/manual');
await mkdir(OUT, { recursive: true });

const problems = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${msg}`); if (!ok) problems.push(msg); };

const browser = await chromium.launch();

async function signIn(page, email, password = 'Demo-Password-2026') {
  await page.goto(`${APP}/login`);
  await page.waitForSelector('text=Sign in to continue', { timeout: 20_000 });
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20_000 });
}

/* ---- desk ---- */
{
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`console error: ${e.message}`));
  await signIn(page, 'admin@xyzschool.test');
  await page.waitForTimeout(1500);

  const railItem = page.getByRole('link', { name: 'Manual', exact: true }).first();
  await railItem.waitFor({ state: 'visible', timeout: 10_000 });
  check(await railItem.isVisible(), 'rail has a Manual item');
  await railItem.click();
  await page.waitForURL('**/manual');
  await page.waitForTimeout(800);

  // Waited for rather than timed: the page now pulls in the graph library, so
  // the lazy chunk lands later than a fixed pause used to allow for.
  const heading = page.locator('main li[id] > div > h2 > button');
  await heading.first().waitFor({ state: 'visible', timeout: 20_000 });
  const questions = await heading.count();
  check(questions === 10, `ten questions listed (found ${questions})`);
  await page.screenshot({ path: `${OUT}/manual-closed.png`, fullPage: false });

  /*
   * Question one is the setup, and it is two levels: a line of eight stage
   * boxes, each a door into that stage's own chart. A canvas is the one thing
   * a unit test cannot see — jsdom measures every box as zero and React Flow
   * draws nothing — so opening a stage, walking to the next and coming back
   * are checked here, in a browser.
   */
  await page.getByRole('button', { name: /I am starting from nothing/i }).click();
  await page.waitForTimeout(1200);

  const canvas = page.locator('.manual-flow').first();
  const boxes = canvas.locator('.react-flow__node');
  const overview = await boxes.count();
  check(overview === 10, `the overview is eight stages between two ends (found ${overview})`);
  check(
    await page.getByText('Eight stages, in this order.').first().isVisible(),
    'the overview says what to do with it',
  );

  // Every box somewhere of its own. Overlap is the failure dagre exists to
  // prevent, and it is invisible to any assertion about text.
  const places = await boxes.evaluateAll((els) =>
    els.map((el) => el.style.transform).filter(Boolean),
  );
  check(new Set(places).size === places.length, 'no two boxes share a position');
  await page.screenshot({ path: `${OUT}/journey-overview.png`, fullPage: false });

  // Into stage 4, the one people miss: a staff record is not a login.
  const door = canvas.locator('.react-flow__node', { hasText: 'Add the people' }).first();
  await door.scrollIntoViewIfNeeded();
  await door.getByRole('button', { name: /Open this stage/i }).click();
  await page.waitForTimeout(900);

  check(
    await page.getByText('Stage 4 of 8: Add the people, and give them a login').isVisible(),
    'pressing a stage opens that stage',
  );
  const inside = await canvas.locator('.react-flow__node').count();
  check(inside > 8 && inside < 20, `a stage is a chart you can follow (${inside} boxes)`);
  check(
    await canvas
      .locator('.react-flow__node', { hasText: 'Press “Create a login” on their row' })
      .first()
      .isVisible(),
    'the stage draws its clicks in order',
  );
  check(
    await canvas.locator('.react-flow__node', { hasText: 'Finished when' }).first().isVisible(),
    'the stage says how to tell it is finished',
  );
  check(
    await canvas.locator('.react-flow__edge-text', { hasText: 'what if' }).first().isVisible(),
    'the exceptions hang off it, labelled',
  );
  await page.screenshot({ path: `${OUT}/journey-stage.png`, fullPage: false });

  await page.getByRole('button', { name: 'Next stage' }).click();
  await page.waitForTimeout(700);
  check(
    await page.getByText('Stage 5 of 8: Say who usually drives which bus').isVisible(),
    'Next stage walks to the one after it',
  );

  await page.getByRole('button', { name: /All eight stages/i }).click();
  await page.waitForTimeout(700);
  const backTo = await canvas.locator('.react-flow__node').count();
  check(backTo === 10, `back returns to the eight stages (found ${backTo})`);

  await canvas.getByRole('button', { name: 'Zoom in' }).click();
  await canvas.getByRole('button', { name: 'Fit the whole chart' }).click();
  await page.waitForTimeout(500);
  check(await canvas.locator('.react-flow__node').first().isVisible(), 'zoom and fit keep it drawn');

  await canvas.getByRole('button', { name: /full screen/i }).click();
  await page.waitForTimeout(700);
  const full = page.locator('.manual-flow').first();
  const size = await full.boundingBox();
  check(size.height > 600, `full screen uses the window (${Math.round(size.height)}px)`);
  await page.screenshot({ path: `${OUT}/journey-chart-full.png`, fullPage: false });
  await full.getByRole('button', { name: /leave full screen/i }).click();
  await page.waitForTimeout(400);

  await page.getByRole('button', { name: /How do I create a trip/i }).click();
  await page.waitForTimeout(1000);
  check(
    await page.getByText('Creating a day of trips').first().isVisible(),
    'flowchart renders when opened',
  );
  const trip = page.locator('.manual-flow').nth(1);
  check(
    await trip
      .locator('.react-flow__node', { hasText: 'Is that date a declared holiday?' })
      .first()
      .isVisible(),
    'a question is drawn as its own box',
  );
  await page.screenshot({ path: `${OUT}/manual-q7.png`, fullPage: true });

  // the deep link from the Trips readiness panel
  await page.goto(`${APP}/trips`);
  await page.waitForTimeout(2500);
  const deep = page.getByRole('link', { name: /How a day gets on the road/i });
  check(await deep.isVisible(), 'Trips panel links to the manual');
  await page.screenshot({ path: `${OUT}/trips-link.png` });
  await deep.click();
  await page.waitForURL('**/manual**');
  await page.waitForTimeout(600);
  const q7 = page.getByRole('button', { name: /How do I create a trip/i });
  check((await q7.getAttribute('aria-expanded')) === 'true', 'deep link opens question 7');

  /*
   * Print.
   *
   * `beforeprint` is what opens the ten questions, and Playwright's media
   * emulation does not fire it — so the event is dispatched here, which is
   * also the honest test: it proves the listener is what does the work,
   * rather than the button.
   */
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(300);
  const openInPrint = await page.locator('.manual .manual-body').evaluateAll((els) =>
    els.every((el) => getComputedStyle(el).display !== 'none'),
  );
  check(openInPrint, 'every answer is open when printing');
  const railInPrint = await page
    .locator('aside')
    .first()
    .evaluate((el) => getComputedStyle(el).display);
  check(railInPrint === 'none', 'the rail is not printed');
  await page.pdf({ path: `${OUT}/manual.pdf`, format: 'A4' }).catch(() => {});
  await page.emulateMedia({ media: 'screen' });

  // dark mode
  await page.getByRole('button', { name: /dark|light|theme/i }).first().click().catch(() => {});
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/manual-dark.png`, fullPage: true });

  await ctx.close();
}

/* ---- crew, on a phone ---- */
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`crew console error: ${e.message}`));
  await signIn(page, 'rahul.patil@xyzschool.test');
  await page.waitForTimeout(1200);
  const icon = page.getByRole('link', { name: 'Manual' });
  check(await icon.isVisible(), 'crew header has the manual icon');
  await icon.click();
  await page.waitForURL('**/crew/manual');
  await page.waitForTimeout(600);
  const crewTitle = page.getByRole('heading', { name: 'Manual', level: 1 });
  await crewTitle.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  check(await crewTitle.isVisible(), 'crew manual opens');
  check(await page.getByRole('link', { name: /SOS/i }).isVisible(), 'SOS still reachable');
  await page.getByRole('button', { name: /What happens on the day/i }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/manual-crew.png`, fullPage: true });
  await ctx.close();
}

/* ---- parent ---- */
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`parent console error: ${e.message}`));
  await signIn(page, 'deshpande@example.test');
  await page.waitForTimeout(1200);
  const icon = page.getByRole('link', { name: 'Manual' });
  check(await icon.isVisible(), 'parent header has the manual icon');
  await icon.click();
  await page.waitForURL('**/family/manual');
  await page.waitForTimeout(600);
  const parentTitle = page.getByRole('heading', { name: 'Manual', level: 1 });
  await parentTitle.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  check(await parentTitle.isVisible(), 'parent manual opens');
  await page.screenshot({ path: `${OUT}/manual-parent.png`, fullPage: true });
  await ctx.close();
}

await browser.close();
console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nno findings');
process.exit(problems.length ? 1 : 0);
