/**
 * Stay signed in.
 *
 *   node scripts/drive-session.mjs [--headed]
 *
 * A user reported being signed out while using the site: leaving for another
 * page and coming back landed on the login screen. The cause was refresh-token
 * rotation meeting a browser, which is not the single client that strict
 * single-use assumes. Two tabs restore the same session from the same cookie;
 * one wins the rotation and the other presents a token spent milliseconds
 * before. That read as a replayed token, so the whole family was revoked and
 * the user was signed out of every tab at once.
 *
 * Unit tests cover the server's half. This covers the half that actually bit:
 * a real browser, a real cookie jar, two real tabs. Each check is a thing the
 * user said should hold — only clicking sign out signs you out.
 */
import { chromium } from 'playwright';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const headed = process.argv.includes('--headed');
const findings = [];
const log = (...a) => console.log(...a);

const onLogin = (page) => /\/login/.test(new URL(page.url()).pathname);

/** Settled enough to tell a restored session from a redirect to the login form. */
async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
}

function check(label, ok, detail) {
  log(`    ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) findings.push(label);
}

async function signIn(page) {
  await page.goto(`${APP}/login`);
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 15_000 });
  await settle(page);
}

const browser = await chromium.launch({ headless: !headed });
// One context is one browser profile: every tab shares the cookie jar, which
// is the whole point — the race is between tabs, not between browsers.
const context = await browser.newContext();

try {
  const tab = await context.newPage();

  log('\nSigning in…');
  await signIn(tab);
  check('signed in', !onLogin(tab), tab.url());

  log('\nReloading the page…');
  await tab.reload();
  await settle(tab);
  check('still signed in after a reload', !onLogin(tab));

  log('\nLeaving the site and coming back…');
  await tab.goto('about:blank');
  await tab.goto(APP);
  await settle(tab);
  check('still signed in after leaving and returning', !onLogin(tab));

  /*
   * The reported bug. Both tabs load at once, so both exchange the same
   * refresh cookie with no ordering between them.
   */
  log('\nOpening a second tab while the first is still open…');
  const second = await context.newPage();
  await Promise.all([second.goto(APP), tab.reload()]);
  await Promise.all([settle(second), settle(tab)]);
  check('the new tab is signed in', !onLogin(second));
  check('the first tab was not signed out by it', !onLogin(tab));

  log('\nReloading both tabs at the same moment…');
  await Promise.all([tab.reload(), second.reload()]);
  await Promise.all([settle(tab), settle(second)]);
  check('both tabs survive a simultaneous reload', !onLogin(tab) && !onLogin(second));

  log('\nWorking on, after the race…');
  await tab.goto(`${APP}/buses`);
  await settle(tab);
  check('can still open a screen that needs the session', !onLogin(tab));

  // The other half of the contract: signing out must still sign out.
  log('\nSigning out on purpose…');
  await second.close();
  await tab.goto(APP);
  await settle(tab);
  await tab.click('button[aria-label="Sign out"], a[aria-label="Sign out"]');
  await tab.waitForURL((u) => /\/login/.test(u.pathname), { timeout: 15_000 });
  check('signing out signs out', onLogin(tab));

  const third = await context.newPage();
  await third.goto(APP);
  await settle(third);
  check('and it stays signed out on a fresh tab', onLogin(third));
} finally {
  await browser.close();
}

log(`\n${'='.repeat(60)}`);
if (findings.length === 0) {
  log('The session holds. Only signing out signs the user out.');
} else {
  log(`${findings.length} finding(s):`);
  findings.forEach((f) => log(`  - ${f}`));
  process.exitCode = 1;
}
