/**
 * Playwright Chromium visual & responsive proof for the finance starter:
 * verifies the 8 main screens, the detail pages, the forms and the side panels in BOTH light and
 * dark mode at 1280x800 and 390x844 (zero pageerror, HTTP 200, visible h1, zero horizontal
 * overflow, @netscript/charts rendered, distinct light vs dark theme backgrounds, no word or
 * record number broken in two, and buttons of at least 44 px under a finger).
 * On /sign-in, each of the three methods shows exactly one form. A refused form in a side panel
 * keeps what was typed and explains the wrong field. A printed invoice shows nothing of the page
 * around it.
 *
 * Usage: node packages/cli/tests/starters/finance/browser.mjs <baseUrl>
 */
import { Buffer } from 'node:buffer';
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
  { path: '/invoices/new', heading: 'New invoice' },
  { path: '/expenses/new', heading: 'Submit expense' },
];

/** Pages of one record: the first link of the list leads there. */
const RECORDS = [
  { list: '/invoices', link: /^\/invoices\/\d+$/ },
  { list: '/expenses', link: /^\/expenses\/\d+$/ },
  { list: '/imports', link: /^\/imports\/\d+$/ },
];

/** Side panels: the button that opens one, and the title that it must show. */
const PANELS = [
  { path: '/payments', button: 'Record payment', title: 'Record a payment' },
  { path: '/team', button: 'Create role', title: 'Create a role' },
  { path: '/team', button: 'Invite member', title: 'Invite a member' },
  { path: '/webhooks', button: 'Add endpoint', title: 'Add an endpoint' },
];

/** Files for the import: what the page says about each one, and what its button offers, if anything. */
const HEAD = 'number,customer_name,customer_email,due_date,amount';
const ROW = 'INV-9001,Linden Health,finance@linden.example,2027-01-15,100.00';
const FILES = [
  { name: 'good', csv: `${HEAD}\n${ROW}\n,,,,\n`, says: '1 row', offers: 'Import 1 row' },
  {
    name: 'first value empty',
    csv: `${HEAD}\n${ROW.replace('INV-9001', '')}`,
    says: 'number is required (max 40 characters)',
  },
  {
    name: 'impossible date',
    csv: `${HEAD}\n${ROW.replace('01-15', '02-31')}\n${ROW}`,
    says: 'due_date must be YYYY-MM-DD',
    offers: 'Import 1 row',
  },
  { name: 'open quotation mark', csv: `${HEAD}\n"${ROW}`, says: 'has no closing quotation mark' },
  {
    name: 'too many rows',
    csv: [HEAD, ...Array(501).fill(ROW)].join('\n'),
    says: 'The file has 501 rows.',
  },
  {
    name: 'column missing',
    csv: `${HEAD.replace(',amount', '')}\n${ROW.replace(',100.00', '')}`,
    says: 'Add amount to the first line of the file.',
  },
];

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile-390', width: 390, height: 844 },
];

const SCHEMES = ['light', 'dark'];

/** Runs in the page: words and record numbers that a line break cuts in two. */
function brokenWords() {
  const root = document.querySelector('dialog[open]') ?? document.querySelector('main');
  const walker = document.createTreeWalker(root ?? document.body, NodeFilter.SHOW_TEXT);
  const broken = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent?.checkVisibility() || parent.closest('pre, option')) continue;
    for (const { 0: word, index } of node.data.matchAll(/[A-Z]{2,}-[\dA-Z-]+|[\p{L}\d]+/gu)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
      if (lines.size > 1) broken.push(word);
    }
  }
  return broken;
}

/** Runs in the page: ids that more than one element has. */
function doubleIds() {
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
  return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
}

/** Runs in the page: buttons that are too small for a finger. */
function smallButtons() {
  const root = document.querySelector('dialog[open]') ?? document.querySelector('main');
  return [...(root ?? document.body).querySelectorAll('.ns-btn')]
    .filter((button) => button.checkVisibility() && button.getBoundingClientRect().height < 43.5)
    .map((button) => button.textContent.trim() || button.getAttribute('aria-label'));
}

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
  // Each method stands alone: choosing one hides the forms of the other two.
  for (
    const [label, intent] of [['Email code', 'code'], ['Email link', 'magic'], [
      'Password',
      'password',
    ]]
  ) {
    await authPage.getByRole('main').getByText(label, { exact: true }).first().click();
    const visible = await authPage.locator('form:has(input[name="intent"])').evaluateAll((forms) =>
      forms.filter((form) => form.checkVisibility()).map((form) =>
        form.querySelector('input[name="intent"]').value
      )
    );
    if (visible.join() !== intent) {
      failures.push(`/sign-in "${label}": expected the form "${intent}", got "${visible.join()}"`);
    }
  }
  const passwordForm = authPage.locator('form:has(input[name="intent"][value="password"])');
  await passwordForm.locator('input[name="email"]').fill('owner@example.com');
  await passwordForm.locator('input[name="password"]').fill('acme-demo-2026');
  await Promise.all([
    authPage.waitForURL((u) => u.pathname.startsWith('/overview'), { timeout: 15_000 }),
    passwordForm.locator('button[type="submit"]').click(),
  ]);
  const storageState = await authContext.storageState();
  for (const { list, link } of RECORDS) {
    await authPage.goto(`${baseUrl}${list}`, { waitUntil: 'networkidle' });
    const paths = await authPage.locator('main a[href]').evaluateAll((links) =>
      links.map((element) => element.getAttribute('href'))
    );
    const path = paths.find((candidate) => link.test(candidate));
    if (path) SCREENS.push({ path, heading: '' });
    else failures.push(`${list}: no link to a record`);
  }
  // In six months, the months that a screen reader hears add up to the amount beside the name.
  await authPage.goto(`${baseUrl}/overview?days=180`, { waitUntil: 'networkidle' });
  const ranking = authPage.locator('figure[data-chart="ranking"]');
  const customers = await ranking.locator('li:not([data-part="ends"])').evaluateAll((rows) =>
    rows.map((row) => {
      const [total, ...months] = [...row.textContent.matchAll(/\$([\d,]+)/g)]
        .map(([, digits]) => Number(digits.replaceAll(',', '')));
      return { total, months };
    })
  );
  if (customers.length === 0) failures.push('/overview: no customers in the ranking');
  for (const { total, months } of customers) {
    const sum = months.reduce((all, month) => all + month, 0);
    if (months.length !== 6 || Math.abs(sum - total) > 6) {
      failures.push(`/overview: the months ${months.join(', ')} are not the amount ${total}`);
    }
  }
  // Before the upload, the page judges a file by the rules of the service.
  await authPage.goto(`${baseUrl}/imports`, { waitUntil: 'networkidle' });
  for (const { name, csv, says, offers } of FILES) {
    const form = authPage.locator('form:has(input[name="csv"])');
    await form.locator('input[type="file"]').setInputFiles({
      name: `${name}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await form.getByText(`${name}.csv`).waitFor({ timeout: 5_000 });
    const text = (await form.innerText()).replace(/\s+/g, ' ');
    const button = form.locator('button[type="submit"]');
    const offered = (await button.innerText()).trim();
    if (
      !text.includes(says) || offered !== (offers ?? 'Import') ||
      await button.isEnabled() !== (offers !== undefined)
    ) {
      failures.push(`/imports "${name}": expected "${says}", got ${offered}: ${text}`);
    }
    await form.getByRole('button', { name: 'Remove the file' }).click();
  }
  await authContext.close();

  for (const scheme of SCHEMES) {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        storageState,
        viewport: { width: vp.width, height: vp.height },
        colorScheme: scheme,
        hasTouch: vp.width < 600,
        isMobile: vp.width < 600,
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
        const twice = await page.evaluate(doubleIds);
        if (twice.length > 0) {
          failures.push(`${scheme}/${vp.name} ${screen.path}: ids used twice: ${twice.join(', ')}`);
        }
        const broken = await page.evaluate(brokenWords);
        if (broken.length > 0) {
          failures.push(`${scheme}/${vp.name} ${screen.path}: broken words: ${broken.join(', ')}`);
        }
        const small = vp.width < 600 ? await page.evaluate(smallButtons) : [];
        if (small.length > 0) {
          failures.push(`${scheme}/${vp.name} ${screen.path}: small buttons: ${small.join(', ')}`);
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

      for (const panel of PANELS) {
        const name = `${scheme}/${vp.name} ${panel.path} "${panel.button}"`;
        await page.goto(`${baseUrl}${panel.path}`, { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: panel.button }).first().click();
        const dialog = page.locator('dialog[open]');
        await dialog.getByRole('heading', { name: panel.title }).waitFor({ timeout: 5_000 });
        await page.waitForTimeout(400);
        const box = await dialog.boundingBox();
        if (!box || box.x < -1 || box.x + box.width > vp.width + 1) {
          failures.push(`${name}: the panel leaves the screen (${JSON.stringify(box)})`);
        }
        const broken = await page.evaluate(brokenWords);
        if (broken.length > 0) failures.push(`${name}: broken words: ${broken.join(', ')}`);
        const small = vp.width < 600 ? await page.evaluate(smallButtons) : [];
        if (small.length > 0) failures.push(`${name}: small buttons: ${small.join(', ')}`);
      }

      // A refused form comes back above the page, with the typed values and the field to correct.
      await page.goto(`${baseUrl}/team`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Create role' }).first().click();
      const role = page.locator('dialog:modal');
      await role.getByLabel('Name', { exact: true }).fill('Owner');
      await role.getByLabel('Description', { exact: true }).fill('A name that is taken');
      await role.getByRole('button', { name: 'Create role' }).click();
      // Without a permission, the message stands at the permissions.
      const permissions = role.getByRole('group', { name: 'Permissions', exact: true });
      await permissions.getByText('Select at least one permission.').waitFor({ timeout: 5_000 });
      await permissions.getByLabel('View overview').check();
      await role.getByRole('button', { name: 'Create role' }).click();
      await role.getByText('is a built-in role').waitFor({ timeout: 5_000 });
      const name = await role.getByLabel('Name', { exact: true }).evaluate((input) => ({
        value: input.value,
        invalid: input.getAttribute('aria-invalid'),
        focused: document.activeElement === input,
        message: document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent,
      }));
      if (
        name.value !== 'Owner' || name.invalid !== 'true' || !name.focused ||
        !name.message?.includes('built-in role')
      ) {
        failures.push(`${scheme}/${vp.name} refused role: name ${JSON.stringify(name)}`);
      }

      // On paper, only the invoice is left, in black on white.
      await page.goto(`${baseUrl}/invoices?status=issued`, { waitUntil: 'networkidle' });
      await page.locator('main a[href^="/invoices/"]:not([href="/invoices/new"])').first().click();
      await page.getByRole('button', { name: 'Print', exact: true }).waitFor({ timeout: 5_000 });
      await page.emulateMedia({ media: 'print', colorScheme: scheme });
      const paper = await page.evaluate(() => {
        const invoice = document.querySelector('.finance-print');
        const seen = [...document.querySelectorAll('h1, h2, nav, button')]
          .filter((element) => element.checkVisibility() && !invoice?.contains(element))
          .map((element) => element.textContent.trim().slice(0, 40));
        const channels = (color) => color.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
        return {
          text: invoice?.checkVisibility() ? invoice.innerText : '',
          seen,
          dark: channels(getComputedStyle(invoice ?? document.body).color).every((c) => c === 0),
          light: [document.documentElement, document.body].every((element) =>
            channels(getComputedStyle(element).backgroundColor).every((c) => c === 255)
          ),
        };
      });
      const missing = ['Invoice', 'INV-', 'Billed to', 'Total', 'Amount due']
        .filter((text) => !paper.text.includes(text));
      if (missing.length > 0 || paper.seen.length > 0 || !paper.dark || !paper.light) {
        failures.push(
          `${scheme}/${vp.name} printed invoice: ${JSON.stringify({ missing, ...paper })}`,
        );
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
    panels: PANELS.length,
    files: FILES.length,
    schemes: SCHEMES,
    viewports: VIEWPORTS.map((v) => v.name),
    backgroundByScheme,
  }),
);
