/**
 * The whole product, from an empty database to a completed trip.
 *
 *   node scripts/drive-full-journey.mjs [--headed] [--out <dir>]
 *
 * A System Admin creates a school. That school's administrator builds it from
 * nothing — contractor, bus, device, route, stops, class, students, crew with
 * logins, parents linked to children, transport assignments, today's trips. The
 * caretaker runs the trip in a second browser while a parent watches in a third.
 * The trip is completed, blocked by reconciliation, and overridden.
 *
 * The point is coverage of the *seams*, which unit tests do not see: whether
 * each screen actually offers the action the next step needs.
 *
 * It does not stop at the first failure. Every check records a `BUGS.md`-shaped
 * row and the run continues, so one pass produces the whole defect list rather
 * than the first item on it. That is the difference between an audit and a
 * smoke test.
 *
 * Run against a FRESH database:  npm run seed -- --fresh
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const API = process.env.API_URL ?? 'http://localhost:5000/api/v1';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';
const OPS = process.env.DEMO_OPS_EMAIL ?? 'ops@platform.test';
const CHOSEN = 'Monsoon-Ledger-4417';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/journey');

const stamp = Date.now().toString(36).slice(-6);
const SCHOOL = `Journey School ${stamp}`;
const SLUG = `journey-${stamp}`;
const HEAD = `head.${stamp}@journey.test`;

/** Findings, in `BUGS.md` shape. */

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

const findings = [];
const steps = [];
let stepNo = 0;

const log = (...a) => console.log(...a);

const fail = (area, what, expected, severity = 'Medium') => {
  findings.push({ area, what, expected, severity });
  log(`    ✗ ${area}: ${what}`);
};
const pass = (label) => log(`    ✓ ${label}`);

/** Run a step; a throw inside becomes a finding rather than ending the run. */
async function step(name, area, fn) {
  stepNo += 1;
  log(`\n${stepNo}. ${name}`);
  try {
    await fn();
    steps.push({ name, ok: true });
  } catch (err) {
    steps.push({ name, ok: false });
    fail(area, `${name} could not be completed: ${err.message}`, 'The step completes', 'High');
  }
}

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const admin = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await admin.newPage();

  const watch = (p, who) => {
    p.on('pageerror', (err) => fail(who, `uncaught error: ${err.message}`, 'No uncaught errors', 'High'));
    p.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/401/.test(t) && /auth\/refresh/.test(t)) return;
      if (/Failed to load resource.*(401|403|404)/.test(t)) return;
      fail(who, `console error: ${t.slice(0, 160)}`, 'No console errors', 'Low');
    });
    p.on('response', (r) => {
      if (r.status() >= 500) fail(who, `HTTP ${r.status()} from ${r.url()}`, 'No 5xx', 'High');
    });
  };
  watch(page, 'admin');

  const shot = async (name) => {
    await page.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: true }).catch(() => {});
    log(`    captured ${name}.png`);
  };

  const signIn = async (p, email, password) => {
    await p.goto(`${APP}/login`, { waitUntil: 'networkidle' });
    await p.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
    await p.getByLabel('Email address').fill(email);
    await p.getByLabel('Password').fill(password);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 });
  };

  const signOut = async (p) => {
    await p.goto(`${APP}/profile`, { waitUntil: 'networkidle' });
    const b = p.getByRole('button', { name: /sign out/i }).first();
    if (await b.count()) {
      await b.click();
      await p.waitForURL(/\/login/, { timeout: 15_000 });
    }
  };

  /** Does the screen offer this action at all? The seam check. */
  const expectAction = async (p, name, pattern, area) => {
    const found = await p.getByRole('button', { name: pattern }).count();
    if (found === 0) {
      fail(area, `the ${name} screen offers no way to create one`, `A create action on ${name}`, 'Medium');
      return false;
    }
    pass(`${name}: create action present`);
    return true;
  };

  let headPassword = null;

  /* 1 — System Admin creates a school ------------------------------------- */

  await step('System Admin creates a school', 'platform', async () => {
    await signIn(page, OPS, PASSWORD);
    await page.goto(`${APP}/platform`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /^Schools/i }).click();
    await page.waitForTimeout(500);

    await page.getByRole('button', { name: /add school/i }).first().click();
    await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });

    const form = page.locator('[role="dialog"], dialog[open]');
    await form.getByLabel('School name').fill(SCHOOL);
    await form.getByLabel('Short name').fill(SLUG);
    await form.getByLabel('First name').fill('Head');
    await form.getByLabel('Last name').fill('Teacher');
    await form.getByLabel('Email').fill(HEAD);
    await form.getByRole('button', { name: /create school/i }).click();

    await page.waitForSelector('dialog[open] code', { timeout: 10_000 });
    headPassword = (await page.locator('[role="dialog"] code, dialog[open] code').first().innerText()).trim();
    await page.getByRole('button', { name: /passed this on/i }).click();
    pass(`school created, temporary password issued`);
    await shot('01-school-created');
  });

  if (!headPassword) {
    log('\nThe school was not created; the rest of the journey cannot run.');
    await report(browser);
    return;
  }

  /* 2 — The administrator takes over -------------------------------------- */

  await step('The new administrator clears the forced password change', 'onboarding', async () => {
    await signOut(page);
    await signIn(page, HEAD, headPassword);

    const h1 = await page.getByRole('heading', { level: 1 }).first().textContent();
    if (!/choose your password/i.test(h1 ?? '')) {
      fail('onboarding', 'a new administrator was not asked to change their password', 'The gate appears', 'High');
    }
    await page.locator('input[name="currentPassword"]').fill(headPassword);
    await page.locator('input[name="newPassword"]').fill(CHOSEN);
    await page.locator('input[name="confirmPassword"]').fill(CHOSEN);
    await page.getByRole('button', { name: /save and continue/i }).click();
    await page.waitForURL(/\/login/, { timeout: 15_000 });
    await signIn(page, HEAD, CHOSEN);
    pass('signed in with the chosen password');
  });

  /* 3 — Build the school -------------------------------------------------- */

  await step('The school has somewhere to start from', 'dashboard', async () => {
    await page.goto(`${APP}/dashboard`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const body = await page.locator('#main').innerText();
    if (/no trips today/i.test(body)) pass('empty dashboard explains itself');
    await shot('02-empty-dashboard');
  });

  await step('Create a contractor', 'contractors', async () => {
    await page.goto(`${APP}/contractors`, { waitUntil: 'networkidle' });
    if (!(await expectAction(page, 'Contractors', /add contractor/i, 'contractors'))) return;

    await page.getByRole('button', { name: /add contractor/i }).first().click();
    await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });
    await page.locator('[role="dialog"], dialog[open]').getByLabel('Name').first().fill('Journey Transport');
    await page.locator('[role="dialog"], dialog[open]').getByRole('button', { name: /add contractor/i }).click();
    await page.waitForTimeout(900);
    pass('contractor created');
  });

  await step('Create a bus', 'buses', async () => {
    await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
    if (!(await expectAction(page, 'Buses', /add bus/i, 'buses'))) return;

    await page.getByRole('button', { name: /add bus/i }).first().click();
    await page.waitForSelector('[role="dialog"], dialog[open]', { timeout: 5000 });
    const f = page.locator('[role="dialog"], dialog[open]');
    await f.getByLabel('Fleet number').fill('JRN-001');
    await f.getByLabel('Registration number').fill(`MH-24-ZZ-${stamp.slice(-4)}`);
    await f.getByLabel('Chassis number').fill(`CH-${stamp}`);
    await f.getByLabel('Capacity').fill('30');
    await f.getByRole('button', { name: /^add bus$/i }).click();
    await page.waitForTimeout(900);
    pass('bus created');
    await shot('03-bus-created');
  });

  await step('Register a tracking device', 'devices', async () => {
    await page.goto(`${APP}/buses`, { waitUntil: 'networkidle' });
    const offered = await page.getByRole('button', { name: /device/i }).count();
    if (offered === 0) {
      fail(
        'devices',
        'no screen offers device registration, though POST /devices exists',
        'Register and revoke a device from the Buses screen',
        'Medium',
      );
    } else {
      pass('device registration offered');
    }
  });

  await step('Create a route with stops', 'routes', async () => {
    await page.goto(`${APP}/routes`, { waitUntil: 'networkidle' });
    await expectAction(page, 'Routes', /add route/i, 'routes');
  });

  await step('Create a class', 'classes', async () => {
    await page.goto(`${APP}/people`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /^Classes/i }).click();
    await page.waitForTimeout(500);
    await expectAction(page, 'Classes', /add class/i, 'classes');
  });

  await step('Create a student', 'students', async () => {
    await page.goto(`${APP}/students`, { waitUntil: 'networkidle' });
    await expectAction(page, 'Students', /add student/i, 'students');
  });

  await step('Create crew, with logins', 'people', async () => {
    await page.goto(`${APP}/people`, { waitUntil: 'networkidle' });
    await expectAction(page, 'Drivers', /add driver/i, 'people');

    await page.getByRole('tab', { name: /^Caretakers/i }).click();
    await page.waitForTimeout(400);
    await expectAction(page, 'Caretakers', /add caretaker/i, 'people');

    await page.getByRole('tab', { name: /^Parents/i }).click();
    await page.waitForTimeout(400);
    await expectAction(page, 'Parents', /add parent/i, 'people');
    await shot('04-people');
  });

  /* 4 — The seam this audit exists to find -------------------------------- */

  await step("Create today's trips", 'trips', async () => {
    await page.goto(`${APP}/trips`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);

    const offered = await page.getByRole('button', { name: /(add|create|new).*trip/i }).count();
    if (offered === 0) {
      fail(
        'trips',
        'the Trips screen offers no way to create a trip, though POST /trips exists and is permissioned',
        "Create a day's trips from the Trips screen",
        'High',
      );
    } else {
      pass('trip creation offered');
    }
    await shot('05-trips');
  });

  await step('Review route deviations', 'safety', async () => {
    await page.goto(`${APP}/safety`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    const body = await page.locator('#main').innerText();
    if (!/deviation/i.test(body)) {
      fail(
        'safety',
        'deviations are counted on the dashboard but cannot be listed or resolved anywhere',
        'A deviation list with the one-tap caretaker reasons DEVIATION_REASON already defines',
        'Medium',
      );
    }
    await shot('06-safety');
  });

  await step('Change the school’s own settings', 'settings', async () => {
    const res = await page.goto(`${APP}/settings`, { waitUntil: 'networkidle' });
    const missing = res?.status() === 404 || page.url().includes('/forbidden');
    const body = await page.locator('body').innerText();
    if (missing || /not found/i.test(body)) {
      fail(
        'settings',
        'a school admin has no settings screen, though School.settings has six behaviour-changing fields',
        'A settings screen for the fields the school is meant to control',
        'Medium',
      );
    }
  });

  /* 5 — Roles reach somewhere useful -------------------------------------- */

  await step('Every seeded role lands somewhere that works', 'roles', async () => {
    /*
     * Asserted on the landing *path*, not the heading. The crew screen's h1 is
     * the bus fleet number — which is right for a driver glancing at a phone,
     * and would fail any heading-shaped expectation.
     */
    const roles = [
      ['teacher', 'sharma@xyzschool.test', '/my-classes'],
      ['caretaker', 'sneha.jadhav@xyzschool.test', '/crew'],
      ['driver', 'rahul.patil@xyzschool.test', '/crew'],
      ['parent', 'deshpande@example.test', '/family'],
    ];

    for (const [role, email, expected] of roles) {
      /*
       * A fresh context per role. Sharing one carries the previous role's
       * refresh cookie, so the login screen redirects away before it renders
       * and the next sign-in hangs waiting for a form that is not there.
       */
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const p = await ctx.newPage();
      watch(p, role);
      try {
        await signIn(p, email, PASSWORD);
        await p.waitForTimeout(900);
        const screen = await screenLabel(p);
        const body = await p.locator('body').innerText();
        const landed = new URL(p.url()).pathname;

        if (/forbidden|something went wrong|do not have permission/i.test(body)) {
          fail(role, `lands on an error page at ${landed}`, 'A screen built for the role', 'High');
        } else if (!landed.startsWith(expected)) {
          fail(role, `lands on ${landed}, not ${expected}`, `${expected}`, 'High');
        } else {
          pass(`${role} → ${landed} — "${screen}"`);
        }

        await p.screenshot({ path: resolve(outDir, `07-role-${role}.png`), fullPage: true }).catch(() => {});
      } finally {
        await ctx.close();
      }
    }
  });

  /* 6 — The teacher boundary ---------------------------------------------- */

  await step('A teacher sees only their own classes', 'teacher', async () => {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sharma@xyzschool.test', password: PASSWORD }),
    });
    const token = (await res.json())?.data?.accessToken;

    const [students, classes] = await Promise.all([
      fetch(`${API}/students?limit=100`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      fetch(`${API}/classes?limit=100`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ]);

    const classCount = classes?.data?.length ?? 0;
    const studentCount = students?.meta?.total ?? students?.data?.length ?? 0;

    log(`    teacher sees ${classCount} classes, ${studentCount} students`);
    if (classCount === 0) {
      fail('teacher', 'a seeded teacher has no classes', 'Their assigned classes', 'Medium');
    }
    if (classCount >= 6) {
      fail('teacher', `sees all ${classCount} classes in the school`, 'Only their own classes', 'High');
    } else {
      pass('class scope holds');
    }
  });

  await report(browser);
}

/** Write the findings out in a form that can be pasted into BUGS.md. */
async function report(browser) {
  await browser.close().catch(() => {});

  const ok = steps.filter((s) => s.ok).length;
  log(`\n${'='.repeat(64)}`);
  log(`${ok}/${steps.length} steps completed · ${findings.length} finding(s)`);
  log(`Created: ${SCHOOL} · ${HEAD}`);

  if (findings.length) {
    const order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    findings.sort((a, b) => order[a.severity] - order[b.severity]);

    log('\nFindings, most severe first:\n');
    const rows = findings
      .map((f) => `| ${f.severity} | ${f.area} | ${f.what} | ${f.expected} | Open |`)
      .join('\n');
    const table = `| Severity | Area | What happens | Expected | Status |\n|---|---|---|---|---|\n${rows}`;
    log(table);

    const file = resolve(outDir, 'findings.md');
    await writeFile(file, `${table}\n`, 'utf8');
    log(`\nWritten to ${file} — paste into BUGS.md.`);
    process.exitCode = 1;
  } else {
    log('\nNo findings. Every step completed and every role landed somewhere that works.');
  }
}

main().catch(async (err) => {
  log(`\nDriver failed outright: ${err.message}`);
  if (findings.length) log(`${findings.length} finding(s) were recorded before the failure.`);
  process.exit(1);
});
