/**
 * Drive the organisation canvas.
 *
 *   node scripts/drive-org-chart.mjs [--headed] [--out <dir>]
 *
 * The canvas is where a school is read and built, so what is worth proving in a
 * real browser is what a build and a unit test cannot see: that it mounts, that
 * the graph is actually laid out rather than stacked in a corner, that opening
 * a node **adds** to the picture instead of replacing it, that a branch costs
 * one request however many children it has, and that the drawer carries the
 * right actions.
 *
 * The in-place assertion is the one that matters most. The screen was a
 * drill-down once, and the difference between "added" and "replaced" is
 * invisible in a screenshot of the thing you just opened — you only see it by
 * checking that everything else is still there.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const ADMIN = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const CONTRACTOR = process.env.DEMO_CONTRACTOR_EMAIL ?? 'admin@abctransport.test';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/org-chart');

let failures = 0;
const pass = (what) => console.log(`  ok    ${what}`);
const fail = (what, detail) => {
  failures += 1;
  console.log(`  FAIL  ${what}${detail ? ` — ${detail}` : ''}`);
};
const check = (condition, what, detail) => (condition ? pass(what) : fail(what, detail));

async function signIn(page, email) {
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  /*
   * `/` is a redirect, not a destination: `RoleHome` renders a <Navigate> to
   * the role's home, so waiting only for "not /login" catches it mid-flight.
   */
  await page.waitForURL((u) => u.pathname !== '/' && !u.pathname.startsWith('/login'), {
    timeout: 15_000,
  });
  return new URL(page.url()).pathname;
}

/** The node boxes currently drawn, by their title line. */
const labels = (page) =>
  page.$$eval('.react-flow__node', (ns) => ns.map((n) => n.innerText.split('\n')[0].trim()));

/** Open a node's branch, by the label on its chevron. */
const openBranch = (page, label) =>
  page.getByRole('button', { name: `Open ${label}`, exact: true }).click();

/** Close it again. */
const closeBranch = (page, label) =>
  page.getByRole('button', { name: `Close ${label}`, exact: true }).click();

/**
 * One node box, matched on its own title.
 *
 * Not `hasText`, which also matches a node whose *caption* contains the string
 * — a class captioned "17 students" is matched by a search for the "17
 * students" node beside it, and `.first()` then picks the wrong one.
 */
const nodeBox = (page, label) =>
  page.locator('.react-flow__node').filter({ has: page.getByText(label, { exact: true }) });

const settle = (page, ms = 1400) => page.waitForTimeout(ms);

/**
 * Park the pointer somewhere harmless.
 *
 * Resting on a node opens its card, and the card takes pointer events so that
 * values can be copied out of it — which means a pointer left over a node from
 * the previous step can be sitting under a card by the time the next click is
 * aimed. Moving away first is what a person does without thinking.
 */
const lookAway = (page) => page.mouse.move(8, 8);

async function main() {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();

  /** Every org-chart request, so the lazy loads can be counted. */
  const calls = [];
  page.on('request', (r) => {
    if (r.url().includes('/org-chart')) calls.push(r.url());
  });

  const crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));

  console.log('\nThe administrator lands on the canvas');
  const landed = await signIn(page, ADMIN);
  check(landed === '/org-chart', 'signing in lands on the chart', `landed on ${landed}`);

  await page.waitForSelector('.react-flow__node', { timeout: 25_000 });
  await settle(page);

  const start = await labels(page);
  check(start[0] === 'Shri Public School', 'the school is the root', `root is ${start[0]}`);
  for (const branch of ['ABC Transport', 'Classes', 'Class teachers', 'Routes']) {
    check(start.includes(branch), `the ${branch} branch is drawn`);
  }
  // The shape of the school, not the school: the deep levels stay closed.
  check(!start.includes('BUS-001'), 'it opens on the overall shape, not everything');

  /*
   * Every box on a spot of its own. Dagre writes the computed position into the
   * value object it was handed, so sharing one between nodes stacks a whole
   * column on top of itself — which looks like a layout that works on a graph
   * that has lost most of its nodes.
   */
  const spots = await page.$$eval('.react-flow__node', (ns) => ns.map((n) => n.style.transform));
  check(new Set(spots).size === spots.length, 'every node is laid out somewhere of its own',
    `${spots.length} nodes, ${new Set(spots).size} positions`);

  check((await page.locator('.react-flow__edge').count()) > 0, 'the nodes are joined by edges');
  check((await page.locator('.react-flow__minimap-node').count()) > 0, 'the minimap draws the graph');

  await page.screenshot({ path: `${outDir}/01-initial.png` });

  console.log('\nOpening a branch adds to the canvas');
  await lookAway(page);
  await openBranch(page, 'ABC Transport');
  await settle(page);

  const withFirm = await labels(page);
  check(withFirm.includes('BUS-001'), 'the firm’s buses appear');
  check(withFirm.includes('Shri Public School'), 'the school is still there');
  check(withFirm.includes('Sharada Travels'), 'the other firm is still there');
  check(withFirm.includes('Classes'), 'the rest of the school is still there');
  check(withFirm.length > start.length, 'the canvas grew rather than changed',
    `${start.length} → ${withFirm.length}`);
  await page.screenshot({ path: `${outDir}/02-firm.png` });

  console.log('\nOpening a bus opens it in place');
  await lookAway(page);
  await openBranch(page, 'BUS-001');
  await settle(page);

  const withBus = await labels(page);
  check(withBus.some((l) => /Rahul|No driver/i.test(l)), 'its driver appears');
  check(withBus.some((l) => /device/i.test(l)), 'its devices appear');
  check(withBus.some((l) => /student/i.test(l)), 'its riders appear');
  // The whole point: the context the bus sits in has not gone anywhere.
  check(withBus.includes('ABC Transport'), 'the firm that runs it is still there');
  check(withBus.includes('Sharada Travels'), 'the rest of the fleet is still there');
  check(withBus.includes('Shri Public School'), 'the school is still there');
  await page.screenshot({ path: `${outDir}/03-bus.png` });

  console.log('\nOpening a roll costs one request, not one per child');
  await lookAway(page);
  await openBranch(page, 'Classes');
  await settle(page);

  const klass = (await labels(page)).find((l) => /^Class \S/.test(l));
  await lookAway(page);
  await openBranch(page, klass);
  await settle(page);

  /*
   * Through the section. Once a class has been divided into any, the roll
   * belongs to the section rather than the class — a child drawn under both
   * would be a child with two node ids, which the canvas cannot lay out.
   */
  const section = (await labels(page)).find((l) => /^Section \S/.test(l));
  check(Boolean(section), 'the class is divided into sections', 'no section drawn');
  await lookAway(page);
  await openBranch(page, section);
  await settle(page);

  /*
   * The roll is the lazy branch: a class, its sections and their class teachers
   * all come down with the root tree, and only the children behind the "N
   * students" node are fetched. So the request is counted on that node.
   */
  const roll = (await labels(page)).find((l) => /^\d+ students$/.test(l));
  check(Boolean(roll), 'the roll hangs off the section', 'labels had no roll');

  const before = calls.length;
  await lookAway(page);
  await openBranch(page, roll);
  await settle(page, 2200);

  check(calls.length - before === 1, 'one request per branch, not one per child',
    `made ${calls.length - before}`);

  /*
   * The children arrive closed. The branch is fetched two levels deep, but
   * drawing the second level would put every child, every parent and every bus
   * on the canvas at once — depth nobody asked for is noise however cheap it
   * was to fetch.
   */
  const afterRoll = await labels(page);
  check(!afterRoll.some((l) => /^No parent linked$/.test(l)), 'the children arrive closed');

  /*
   * Closed, but openable. That is the whole of the behaviour: the branch was
   * fetched two levels deep and only the first is drawn, so each child keeps
   * a chevron for whoever wants their parents and their bus.
   */
  const childCanOpen = await page.$$eval('.react-flow__node', (ns) =>
    ns
      .filter((n) => /\bSTUDENT\b/.test(n.innerText))
      .every((n) => Boolean(n.querySelector('button[aria-label^="Open "]'))),
  );
  check(childCanOpen, 'each child keeps a chevron to open themselves with');
  check((await labels(page)).includes('Shri Public School'), 'the school is still there');
  await page.screenshot({ path: `${outDir}/04-roll.png` });

  console.log('\nClosing a branch takes its own back, and nothing else');
  const opened = (await labels(page)).length;
  await closeBranch(page, 'ABC Transport');
  await settle(page);

  const closed = await labels(page);
  check(!closed.includes('BUS-001'), 'the firm’s buses go away');
  check(closed.includes('ABC Transport'), 'the firm itself stays');
  check(closed.includes(section), 'the class branch is untouched');
  check(closed.length < opened, 'the canvas shrank', `${opened} → ${closed.length}`);

  // Reopening must not restore the bus branch that was open inside it.
  await lookAway(page);
  await openBranch(page, 'ABC Transport');
  await settle(page);
  check(!(await labels(page)).some((l) => /Rahul/.test(l)),
    'reopening does not restore what was closed inside it');

  console.log('\nClicking a node opens the drawer');
  await lookAway(page);
  await nodeBox(page, 'ABC Transport').first().click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10_000 });
  const drawer = await page.textContent('[role="dialog"]');
  check(/ABC Transport/.test(drawer), 'the drawer names the node');
  check(/Add a bus/i.test(drawer), 'it offers the actions for that kind');
  check(/branch on the canvas/i.test(drawer), 'it offers to open the branch');
  await page.screenshot({ path: `${outDir}/05-drawer.png` });
  await page.keyboard.press('Escape');
  await settle(page, 600);

  console.log('\nA bus with no crew can be given one');
  await lookAway(page);
  await nodeBox(page, 'BUS-001').click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10_000 });
  const crew = page.getByRole('button', { name: /Set the crew/i });
  check((await crew.count()) > 0, 'the bus drawer offers the crew action');

  if (await crew.count()) {
    await crew.first().click();
    await settle(page, 1800);
    const form = await page.textContent('[role="dialog"]');
    check(/Driver/i.test(form) && /Caretaker/i.test(form),
      'the crew drawer offers a driver and a caretaker');
    await page.screenshot({ path: `${outDir}/06-crew.png` });
    await page.keyboard.press('Escape');
  }

  console.log('\nSearch finds a child and opens the way to them');
  await page.getByRole('button', { name: /Close every branch/i }).click();
  await settle(page);

  const shut = (await labels(page)).length;
  await page.getByLabel('Search the school').fill('Aarav Deshpande');
  await page.waitForSelector('[role="option"]', { timeout: 15_000 });
  await settle(page, 600);

  const option = await page.locator('[role="option"]').first().innerText();
  check(/Aarav Deshpande/.test(option), 'the result names the record');
  check(/STUDENT/i.test(option), 'it says what kind of thing it is');
  // The chain is what tells two children of the same name apart.
  check(/Classes/.test(option) && /Section/.test(option), 'it shows the chain to it');
  await page.screenshot({ path: `${outDir}/12-search.png` });

  await page.locator('[role="option"]').first().click();
  await settle(page, 4000);

  const found = await labels(page);
  check(found.some((l) => /Aarav Deshpande/.test(l)), 'the child is drawn');
  check(found.length > shut, 'the way to them was opened', `${shut} -> ${found.length}`);
  check(found.includes('Shri Public School'), 'in the context of the school');

  const ringed = await page.$$eval('.react-flow__node', (ns) =>
    ns.filter((n) => n.innerHTML.includes('ring-amber')).map((n) => n.innerText.split('\n')[0]),
  );
  check(ringed.some((l) => /Aarav Deshpande/.test(l)), 'and ringed, so it is findable in the graph');

  /*
   * The way to them is opened; they are not. Somebody who searched for a child
   * asked to see the child, not three boxes — and the record is ringed and
   * framed, so opening it is one more click for whoever wants one.
   */
  const around = await labels(page);
  check(!around.some((l) => /^No parent linked$/.test(l)), 'and left closed, not unpacked');
  await page.screenshot({ path: `${outDir}/13-revealed.png` });

  console.log('\nA branch can be moved by dragging it');
  await page.getByRole('button', { name: /Close every branch/i }).click();
  await settle(page);
  await lookAway(page);
  await openBranch(page, 'ABC Transport');
  await settle(page);

  const box = (label) =>
    page.locator('.react-flow__node').filter({ has: page.getByText(label, { exact: true }) });

  /*
   * From the handle, not the box. The boxes are placed by dagre and are not
   * draggable — a line pulled out of the dot on the right edge is the gesture,
   * and it is the only one that can mean "this belongs over there".
   */
  const handle = await box('BUS-002')
    .filter({ hasText: 'seats' })
    .first()
    .locator('.react-flow__handle-right')
    .boundingBox();
  const firm = await box('Sharada Travels').first().boundingBox();

  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(firm.x + firm.width / 2, firm.y + firm.height / 2, { steps: 25 });
  await page.mouse.up();
  await settle(page, 1400);

  const confirm = page.locator('dialog').first();
  check((await confirm.count()) > 0, 'a line from a bus onto a firm asks before writing');

  if (await confirm.count()) {
    const asked = await confirm.innerText();
    check(/Move BUS-002 to Sharada Travels/.test(asked), 'it names what it is about to do');
    await page.screenshot({ path: `${outDir}/14-drag.png` });

    // Cancelled, so the drive leaves the demo school as it found it.
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settle(page, 600);
  }


  console.log('\nThe filter narrows down to one record');
  await lookAway(page);
  await page.getByRole('button', { name: /Close every branch/i }).click();
  await settle(page);

  await page.getByRole('button', { name: 'Filters' }).click();
  await settle(page, 800);
  await page.getByRole('button', { name: 'Students', exact: true }).click();
  await settle(page, 1600);

  const dropdowns = () => page.locator('select');
  const named = await page.locator('label').allInnerTexts();
  check(named.includes('Class'), 'choosing a kind reveals what narrows it');
  check(named.includes('Section'), 'and the one below that');
  check(named.includes('Student'), 'and ends in the records themselves');

  await dropdowns().first().selectOption({ label: 'Class 8' });
  await settle(page, 1500);
  await dropdowns().nth(1).selectOption({ index: 1 });
  await settle(page, 1800);

  const picker = dropdowns().nth(2);
  const offered = (await picker.locator('option').count()) - 1;

  /*
   * The whole register, not a sample of it. Each kind is capped at a handful
   * when several are searched at once, which is right for a search and wrong
   * for a list somebody is picking a name out of.
   */
  check(offered > 8, 'the picker offers the whole register', `${offered} offered`);

  const chosen = (await picker.locator('option').allInnerTexts())[1];
  await page.screenshot({ path: `${outDir}/15-cascade.png` });

  await picker.selectOption({ index: 1 });
  await settle(page, 4200);

  const seen = await page.$$eval('.react-flow__node', (ns) =>
    ns
      .filter((n) => {
        const r = n.getBoundingClientRect();
        return r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
      })
      .map((n) => ({ label: n.innerText.split('\n')[0].trim(), ringed: n.innerHTML.includes('ring-amber') })),
  );

  const labelsSeen = seen.map((n) => n.label);
  check(labelsSeen.includes('Shri Public School'), 'the school is in view');
  check(labelsSeen.includes('Classes'), 'and the branch it came through');
  check(labelsSeen.some((l) => /^Class /.test(l)), 'and the class');
  check(labelsSeen.some((l) => /^Section /.test(l)), 'and the section');

  /*
   * The chain, in view, not merely loaded. Landing zoomed in on one box among
   * its siblings says nothing about where it sits, which is what the question
   * was actually asking.
   */
  check(
    seen.some((n) => n.ringed && chosen.startsWith(n.label)),
    'with the record itself ringed',
    `expected ${chosen}`,
  );
  await page.screenshot({ path: `${outDir}/16-cascade-revealed.png` });

  console.log('\nEvery kind narrows the same way');
  for (const [kind, expected] of [
    ['Teachers', 'Teacher'],
    ['Buses', 'Bus'],
    ['Stops', 'Stop'],
    ['Drivers', 'Driver'],
  ]) {
    await lookAway(page);
    await page.getByRole('button', { name: 'Filters' }).click();
    await settle(page, 700);
    await page.getByRole('button', { name: kind, exact: true }).click();
    await settle(page, 1600);

    const fields = await page.locator('label').allInnerTexts();
    const options = (await dropdowns().last().locator('option').count()) - 1;

    check(fields.includes(expected), `${kind} ends in a ${expected.toLowerCase()} picker`);
    check(options > 0, `and offers some`, `${options} offered`);

    await page.getByRole('button', { name: 'Filters' }).click();
    await settle(page, 400);
  }


  console.log('\nThe contractor sees only their own operation');
  /*
   * Its own context. A second tab shares the session cookie, so `/login`
   * bounces back to the administrator's canvas and the contractor is never
   * signed in — which would quietly check the wrong person's tree.
   */
  const theirContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const other = await theirContext.newPage();
  await signIn(other, CONTRACTOR);
  await other.goto(`${APP}/org-chart`, { waitUntil: 'networkidle' });
  await other.waitForSelector('.react-flow__node', { timeout: 25_000 });
  await settle(other);

  const theirs = await labels(other);
  check(!theirs.includes('Sharada Travels'), 'a rival firm is not on their canvas');
  check(!theirs.includes('Classes'), 'the classes are not on their canvas');
  check(!theirs.includes('Administrators'), 'the administrators are not on their canvas');
  check(theirs.includes('ABC Transport'), 'their own firm is');
  await other.screenshot({ path: `${outDir}/07-contractor.png` });

  console.log('\nIt works on a phone');
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`${APP}/org-chart`, { waitUntil: 'networkidle' });
  await phone.waitForSelector('.react-flow__node', { timeout: 25_000 });
  await settle(phone);

  const overflow = await phone.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  check(!overflow, 'the page does not scroll sideways at phone width');
  await phone.screenshot({ path: `${outDir}/08-phone.png` });

  check(crashes.length === 0, 'nothing threw', crashes.join('; '));

  await browser.close();

  console.log(`\nScreenshots in ${outDir}`);
  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
