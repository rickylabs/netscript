import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const baseURL = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const guides = [
  'guides/',
  'guides/jobs/run-a-polyglot-task/',
  'guides/ai/build-a-durable-chat/',
  'guides/jobs/sagas-streams-and-triggers/',
  'guides/auth/configure-auth-and-directory/',
  'guides/notifications/send-notifications/',
  'guides/plugins/author-a-plugin/',
  'guides/operations/deploy-and-operate/',
];
const [index, polyglot, chat] = guides;
test.use({ baseURL });

async function expectSquareCorners(page: Page): Promise<void> {
  const rounded = await page.locator('body *').evaluateAll((elements) =>
    elements.filter((element) => getComputedStyle(element).borderRadius !== '0px')
      .map((element) => element.outerHTML.slice(0, 140))
  );
  expect(rounded, page.url()).toEqual([]);
}

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({
    id,
    targets: nodes.map(({ target }) => target),
  }))).toEqual([]);
}

for (const address of guides) {
  test(`guides: /${address} keeps square corners, accessible controls and Explorer links`, async (
    { page },
    info,
  ) => {
    const phone = info.project.use.viewport?.width === 390;
    const scheme = info.project.use.colorScheme;
    const width = phone ? 390 : 1440;
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    expect((await page.goto(address))?.status()).toBe(200);
    await page.evaluate(() => document.fonts.ready);
    await expectSquareCorners(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const paths = page.locator('article a[href*="/explore/?"]');
    await expect(paths).toHaveCount(address === index ? 9 : 1);
    for (const path of await paths.all()) {
      await expect(path).toHaveAttribute(
        'href',
        /\/explore\/\?view=system&scenario=[\w-]+&scale=(path|map)&.*node=/,
      );
    }
    const card = page.locator('.docs-related .ns-card').first();
    await expect(card).toHaveCSS('width', '3px', { pseudo: 'before' });
    await expect(card).toHaveCSS('height', '3px', { pseudo: 'after' });
    if (address !== index) {
      const step = page.locator('.docs-step__number').first();
      await expect(step).toHaveCSS('width', '3px', { pseudo: 'before' });
      await expect(page.locator('.code-check')).toHaveCount(1);
      const code = page.locator('.code-block pre:visible');
      expect(
        await code.evaluateAll((blocks) =>
          blocks.filter((b) => b.scrollWidth > b.clientWidth).length
        ),
      ).toBe(0);
    }
    const folder = process.env.DOCS_GUIDE_SCREENSHOTS;
    const name = address === index
      ? 'guides-index'
      : address === polyglot
      ? 'polyglot-guide'
      : address === chat
      ? 'durable-chat-guide'
      : '';
    if (
      folder && name &&
      (scheme === 'dark' ? address !== index || !phone : !phone && address !== chat)
    ) {
      await page.screenshot({ path: `${folder}/${name}-${scheme}-${width}.png`, fullPage: true });
    }
    await expectAccessible(page);
    if (!phone) {
      const active = page.locator('.docs-columns .docs-contents [aria-current=page]');
      await expect(active).toHaveCSS('width', '3px', { pseudo: 'before' });
      await page.emulateMedia({ forcedColors: 'active' });
      await expect(active).toHaveCSS('outline-style', 'solid');
    }
  });
}

test('guides: filtering by task and package also narrows the section links', async ({ page }) => {
  await page.goto(index);
  const filter = page.getByRole('searchbox', { name: 'Find a guide by task or package' });
  const groups = page.locator('.guide-group:visible');
  await expect(groups).toHaveCount(9);
  await filter.fill('  PolyGLOT  ');
  await expect(groups).toHaveCount(1);
  await expect(groups).toContainText('Run a polyglot task');
  await filter.fill('@netscript/directory-ldap');
  await expect(groups).toHaveCount(1);
  await expect(groups).toContainText('Identity and notifications');
  await expect(page.locator('#on-this-page li:not([hidden]) a')).toHaveAttribute(
    'aria-current',
    'location',
  );
  await filter.fill('unknown-package');
  await expect(groups).toHaveCount(0);
  await expect(page.locator('.guide-filter [role=status]')).toContainText('No matching guides');
  await filter.clear();
  await expect(groups).toHaveCount(9);
  await expect(page.locator('#on-this-page li:not([hidden])')).toHaveCount(9);
});

test('guides: all runtime plates select their code, with info and warning rails', async ({ page }) => {
  await page.goto(polyglot);
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText([
    'Deno',
    'Python',
    '.NET',
    'Shell',
    'PowerShell',
    'cmd',
    'Executable',
  ]);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Python');
  for (
    const [i, runtime] of ['deno', 'python', 'dotnet', 'shell', 'powershell', 'cmd', 'executable']
      .entries()
  ) {
    await tabs.nth(i).click();
    await expect(page.getByRole('tabpanel')).toContainText(`runtime('${runtime}')`);
    await expect(tabs.nth(i).locator('.docs-raised')).toHaveCSS('width', '3px', {
      pseudo: 'before',
    });
  }
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Deno');
  for (const variant of ['info', 'warning']) {
    const note = page.locator(`.docs-callout[data-variant=${variant}]`);
    await expect(note).toHaveCSS('border-left-width', '3px');
    await expect(note).toHaveCSS('border-top-width', '0px');
  }
  const wrap = page.getByRole('button', { name: 'Wrap lines' }).first();
  const wrapped = await wrap.getAttribute('aria-pressed');
  await wrap.click();
  await expect(wrap).toHaveAttribute('aria-pressed', String(wrapped !== 'true'));
  await expectSquareCorners(page);
});

test(
  'guides: tasks and all runtime examples remain available without scripts',
  async ({ browser }, info) => {
    const page = await browser.newPage({
      baseURL,
      javaScriptEnabled: false,
      viewport: info.project.use.viewport,
    });
    try {
      await page.goto(index);
      await expect(page.locator('.guide-filter')).toBeHidden();
      await expect(page.locator('.guide-group:visible')).toHaveCount(9);
      await page.goto(polyglot);
      await expect(page.locator('.code-block__file:visible')).toHaveCount(7);
    } finally {
      await page.close();
    }
  },
);
