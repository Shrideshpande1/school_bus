/**
 * Walk the app in dark mode.
 *
 *   node scripts/drive-theme.mjs [--headed] [--out <dir>]
 *
 * Dark mode is the one change that can make a screen unreadable without
 * breaking anything a test would notice: the markup is identical, the API is
 * identical, every assertion still passes, and the text is grey on grey. The
 * only way to catch it is to look.
 *
 * So this does two things a unit test cannot. It flips the theme through the
 * header control the way a user would and checks the choice survives a reload —
 * a theme that resets on refresh is worse than none. And it measures the
 * contrast of the body text on each screen against the surface behind it,
 * failing below the WCAG AA threshold for normal text, which is what catches a
 * `text-gray-600` that was never given a dark counterpart.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL ?? 'admin@xyzschool.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Password-2026';

const headed = process.argv.includes('--headed');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(outIndex > -1 ? process.argv[outIndex + 1] : 'screenshots/theme');

const problems = [];
const log = (...a) => console.log(...a);

/** WCAG relative luminance, then the contrast ratio between two colours. */
const CONTRAST_HELPERS = `
  function parse(c) {
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(',').map((n) => parseFloat(n));
    return { r, g, b, a: Number(a) };
  }
  function lum({ r, g, b }) {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function ratio(fg, bg) {
    const a = lum(fg) + 0.05;
    const b = lum(bg) + 0.05;
    return a > b ? a / b : b / a;
  }
  /** Walks up for the first ancestor that actually paints a background. */
  function surfaceOf(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor);
      if (bg && bg.a > 0.5) return bg;
      node = node.parentElement;
    }
    return { r: 17, g: 24, b: 39, a: 1 };
  }
`;

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();

  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/401/.test(t) && /auth\/refresh/.test(t)) return;
    if (/Failed to load resource.*(401|403)/.test(t)) return;
    problems.push(`console: ${t.slice(0, 140)}`);
  });

  log('\nSigning in…');
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Sign in to continue', { timeout: 15_000 });
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

  /* The toggle --------------------------------------------------------- */

  log('\nSwitching to dark mode…');
  await page.getByRole('button', { name: /switch to dark mode/i }).click();
  await page.waitForTimeout(400);

  const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  log(`  dark class applied: ${dark}`);
  if (!dark) problems.push('theme: the toggle did not apply the dark class');

  const scheme = await page.evaluate(() => document.documentElement.style.colorScheme);
  log(`  color-scheme: ${scheme}`);
  if (scheme !== 'dark') {
    problems.push('theme: color-scheme was not set, so native controls stay light');
  }

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const survived = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  log(`  survives a reload: ${survived}`);
  if (!survived) problems.push('theme: the choice did not survive a reload');

  /* Every screen ------------------------------------------------------- */

  const screens = [
    ['/dashboard', '01-dashboard'],
    ['/buses', '02-buses'],
    ['/contractors', '03-contractors'],
    ['/routes', '04-routes'],
    ['/students', '05-students'],
    ['/people', '06-people'],
    ['/trips', '07-trips'],
    ['/safety', '08-safety'],
    ['/live', '09-live'],
    ['/profile', '10-profile'],
  ];

  log('\nChecking contrast on each screen…');

  for (const [path, name] of screens) {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);

    const worst = await page.evaluate(`(() => {
      ${CONTRAST_HELPERS}
      const out = [];
      const nodes = document.querySelectorAll('#main p, #main span, #main td, #main th, #main dd, #main dt, #main h1, #main h2');
      for (const el of nodes) {
        const text = (el.textContent ?? '').trim();
        if (!text || el.children.length > 0) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;

        const style = getComputedStyle(el);
        const fg = parse(style.color);
        if (!fg || fg.a < 0.5) continue;

        const size = parseFloat(style.fontSize);
        const weight = parseInt(style.fontWeight, 10) || 400;
        // WCAG "large text": 18.66px bold, or 24px.
        const large = size >= 24 || (size >= 18.66 && weight >= 700);
        const threshold = large ? 3 : 4.5;

        const value = ratio(fg, surfaceOf(el));
        if (value < threshold) {
          out.push({ text: text.slice(0, 40), ratio: Math.round(value * 100) / 100, threshold });
        }
      }
      return out.slice(0, 5);
    })()`);

    await page.screenshot({ path: resolve(outDir, `dark-${name}.png`), fullPage: true });

    if (worst.length) {
      log(`  ${path}: ${worst.length} low-contrast element(s)`);
      for (const w of worst) {
        log(`      "${w.text}" at ${w.ratio}:1 (needs ${w.threshold}:1)`);
        problems.push(`${path}: "${w.text}" reads at ${w.ratio}:1 in dark mode, needs ${w.threshold}:1`);
      }
    } else {
      log(`  ${path}: ok`);
    }
  }

  await browser.close();
}

main()
  .then(() => {
    log(`\nScreenshots in ${outDir}`);
    if (problems.length) {
      log(`\n${problems.length} problem(s):`);
      for (const p of problems) log(`  - ${p}`);
      process.exit(1);
    }
    log('\nDark mode holds: the toggle persists and every screen clears WCAG AA.');
  })
  .catch((err) => {
    log(`\nDriver failed: ${err.message}`);
    if (problems.length) for (const p of problems) log(`  - ${p}`);
    process.exit(1);
  });
