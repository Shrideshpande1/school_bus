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

  const questions = await page.locator('main li[id] > div > h2 > button').count();
  check(questions === 10, `ten questions listed (found ${questions})`);
  await page.screenshot({ path: `${OUT}/manual-closed.png`, fullPage: false });

  /*
   * Question one is the setup journey, and it is the reason somebody opens
   * this page at all. Check it opens, walks, and that pressing a stage out of
   * order works — a reader who has already done four of them will.
   */
  await page.getByRole('button', { name: /I am starting from nothing/i }).click();
  await page.waitForTimeout(500);
  const stages = page.getByRole('tab');
  const stageCount = await stages.count();
  check(stageCount === 8, `the journey has eight stages (found ${stageCount})`);
  check(
    (await stages.nth(0).getAttribute('aria-selected')) === 'true',
    'the first stage opens by default',
  );
  check(await page.getByText('Do this, in this order').isVisible(), 'the stage shows its steps');
  check(
    await page.getByText('You have finished this stage when').isVisible(),
    'the stage says how to tell it is finished',
  );
  await page.screenshot({ path: `${OUT}/journey-stage-1.png`, fullPage: true });

  await page.getByRole('button', { name: /^Next: Bus$/i }).click();
  await page.waitForTimeout(300);
  check(
    (await stages.nth(1).getAttribute('aria-selected')) === 'true',
    'Next walks to the following stage',
  );
  check(
    await page.getByText('If you skip this stage').isVisible(),
    'the stage names what breaks if it is skipped',
  );
  await page.screenshot({ path: `${OUT}/journey-stage-2.png`, fullPage: true });

  await stages.nth(6).click();
  await page.waitForTimeout(300);
  check(
    (await stages.nth(6).getAttribute('aria-selected')) === 'true',
    'a stage can be opened out of order',
  );
  await page.screenshot({ path: `${OUT}/journey-stage-7.png`, fullPage: true });

  await page.getByRole('button', { name: /How do I create a trip/i }).click();
  await page.waitForTimeout(400);
  check(await page.getByText('Creating a day of trips').isVisible(), 'flowchart renders when opened');
  check(await page.getByText(/one trip per bus per direction per date/i).first().isVisible(), 'flow node text visible');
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
  check(await page.getByRole('heading', { name: 'Manual', level: 1 }).isVisible(), 'crew manual opens');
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
  check(await page.getByRole('heading', { name: 'Manual', level: 1 }).isVisible(), 'parent manual opens');
  await page.screenshot({ path: `${OUT}/manual-parent.png`, fullPage: true });
  await ctx.close();
}

await browser.close();
console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nno findings');
process.exit(problems.length ? 1 : 0);
