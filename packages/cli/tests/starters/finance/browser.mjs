/**
 * Playwright Chromium visual & responsive proof for the finance starter:
 * verifies all 8 main screens in BOTH light and dark mode at 1280x800 and 390x844
 * (zero pageerror, HTTP 200, visible h1, zero horizontal overflow, @netscript/charts rendered,
 * and distinct light vs dark theme backgrounds).
 *
 * Usage: node packages/cli/tests/starters/finance/browser.mjs <baseUrl>
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../../');
const require = createRequire(import.meta.url);
const { chromium } = require(
  resolve(repoRoot, 'tools/fresh-ui-browser/node_modules/playwright-core'),
);

const baseUrl = process.argv[2];
if (!baseUrl) {
  console.error('Usage: node browser.mjs <baseUrl>');
  process.exit(2);
}

const SCREENS = [
  { path: '/overview', heading: 'Overview', expectCharts: true },
  { path: '/invoices', heading: 'Invoices' },
  { path: '/expenses', heading: 'Expenses' },
  { path: '/payments', heading: 'Payments' },
  { path: '/imports', heading: 'Imports' },
  { path: '/audit', heading: 'Audit log' },
  { path: '/team', heading: 'Team' },
  { path: '/webhooks', heading: 'Webhooks' },
];

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile-390', width: 390, height: 844 },
];

const SCHEMES = ['light', 'dark'];

const browser = await chromium.launch({ headless: true });
const failures = [];
const backgroundByScheme = {};

try {
  // Authenticate once as seeded Owner via the real password form on /sign-in.
  const authContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const authPage = await authContext.newPage();
  const signInRes = await authPage.goto(`${baseUrl}/sign-in`, { waitUntil: 'networkidle' });
  if (!signInRes || signInRes.status() !== 200) {
    throw new Error(`/sign-in returned ${signInRes?.status()}`);
  }
  const passwordForm = authPage.locator('form:has(input[name="intent"][value="password"])');
  await passwordForm.locator('input[name="email"]').fill('owner@example.com');
  await passwordForm.locator('input[name="password"]').fill('acme-demo-2026');
  await Promise.all([
    authPage.waitForURL((u) => u.pathname.startsWith('/overview'), { timeout: 15_000 }),
    passwordForm.locator('button[type="submit"]').click(),
  ]);
  const storageState = await authContext.storageState();
  await authContext.close();

  for (const scheme of SCHEMES) {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        storageState,
        viewport: { width: vp.width, height: vp.height },
        colorScheme: scheme,
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(String(err)));

      for (const screen of SCREENS) {
        pageErrors.length = 0;
        const response = await page.goto(`${baseUrl}${screen.path}`, {
          waitUntil: 'networkidle',
          timeout: 20_000,
        });
        if (!response || response.status() !== 200) {
          failures.push(`${scheme}/${vp.name} ${screen.path}: HTTP ${response?.status()}`);
          continue;
        }
        // Apply explicit data-scheme attribute matching Fresh UI ThemeToggle (preserving data-theme).
        await page.evaluate((mode) => {
          document.documentElement.setAttribute('data-scheme', mode);
        }, scheme);
        await page.waitForTimeout(150);

        const metrics = await page.evaluate(() => {
          const h1 = document.querySelector('h1');
          const bg = getComputedStyle(document.body).backgroundColor;
          const charts = document.querySelectorAll('.ns-plot, [data-chart]').length;
          return {
            h1Text: h1?.textContent?.trim() ?? '',
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            bg,
            charts,
          };
        });

        if (screen.path === '/overview' && vp.name === 'desktop') {
          backgroundByScheme[scheme] = metrics.bg;
        }
        if (!metrics.h1Text.toLowerCase().includes(screen.heading.toLowerCase())) {
          failures.push(
            `${scheme}/${vp.name} ${screen.path}: expected h1 "${screen.heading}", got "${metrics.h1Text}"`,
          );
        }
        if (metrics.scrollWidth > metrics.innerWidth + 1) {
          failures.push(
            `${scheme}/${vp.name} ${screen.path}: horizontal overflow scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
          );
        }
        if (screen.expectCharts && metrics.charts < 1) {
          failures.push(
            `${scheme}/${vp.name} ${screen.path}: expected @netscript/charts to render`,
          );
        }
        if (pageErrors.length > 0) {
          failures.push(`${scheme}/${vp.name} ${screen.path}: pageerror: ${pageErrors.join('; ')}`);
        }
      }
      await context.close();
    }
  }

  if (
    !backgroundByScheme.light ||
    !backgroundByScheme.dark ||
    backgroundByScheme.light === backgroundByScheme.dark
  ) {
    failures.push(
      `Expected distinct light/dark body background colors, got light=${backgroundByScheme.light} dark=${backgroundByScheme.dark}`,
    );
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(
    'Finance browser verification failed:\n' + failures.map((f) => `- ${f}`).join('\n'),
  );
  process.exit(1);
}

console.log(
  JSON.stringify({
    ok: true,
    screens: SCREENS.length,
    schemes: SCHEMES,
    viewports: VIEWPORTS.map((v) => v.name),
    backgroundByScheme,
  }),
);
