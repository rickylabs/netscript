/** The home page, the first starter and the first concept of `apps/docs`. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const SITE = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const PAGES = ['', 'starters/shop/', 'concepts/durability/'];
const ANSWERS = [401, 403, 400, 409, 200];
/** The sizes of a drawing that the reader sees. */
const DRAWINGS = '.docs-figure svg[role=img]:visible, .home svg[role=img]:visible';

test.use({ baseURL: SITE });

async function visit(page: Page, address = ''): Promise<void> {
  expect((await page.goto(address))?.status(), address).toBe(200);
  await page.evaluate(() => document.fonts.ready);
}

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
  ).toEqual([]);
}

const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 768;

/** The install command of the home page, without the line breaks that its box needs. */
async function command(page: Page): Promise<string> {
  const text = await page.locator('.home-hero .code-block pre').innerText();
  return text.replace(/\\\n\s*/g, '').replace(/ +/g, ' ');
}

for (const address of PAGES) {
  test(`documentation home: /${address} fits each width`, async ({ page }) => {
    await visit(page, address);
    for (const width of [1440, 1200, 1024, 768, 360, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px`)
        .toBeLessThanOrEqual(width);
    }
  });

  test(`documentation home: /${address} keeps its drawings in forced colours and in print`, async ({ page }) => {
    await visit(page, address);
    const drawings = await page.locator(DRAWINGS).count();
    await page.emulateMedia({ forcedColors: 'active' });
    await expectAccessible(page);
    await expect(page.locator(DRAWINGS)).toHaveCount(drawings);
    await page.emulateMedia({ forcedColors: 'none', media: 'print' });
    await expect(page.locator('h1')).toBeVisible();
    for (
      const list of await page.locator('[role=tablist], [data-choice], .code-block__copy').all()
    ) {
      await expect(list).toBeHidden();
    }
  });
}

test('documentation home: each tab shows its form and its answer', async ({ page }) => {
  await visit(page);
  const panel = page.locator('.home-answers [role=tabpanel]:visible');
  await expect(panel).toHaveCount(1);
  await expect(panel).toContainText('"status": 409');
  for (const status of ANSWERS) {
    const tab = page.locator(`#answer-tab-${status}`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.home-answers [aria-selected=true]')).toHaveCount(1);
    await expect(panel).toHaveCount(1);
    await expect(panel).toHaveAttribute('id', `answer-panel-${status}`);
    await expect(panel.locator('.home-browser')).toBeVisible();
  }
  await expectAccessible(page);
});

test('documentation home: the arrow keys move between the tabs', async ({ page }) => {
  await visit(page);
  await page.locator('#answer-tab-409').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#answer-tab-200')).toBeFocused();
  await expect(page.locator('#answer-panel-200')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#answer-tab-401')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#answer-tab-409')).toBeFocused();
  await expect(page.locator('#answer-panel-409')).toBeVisible();
});

test(
  'documentation home: a theme changes the picture, the command and the address',
  async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await visit(page);
    const scheme = info.project.use.colorScheme;
    const picture = page.locator('[data-theme-picture]');
    expect(await command(page)).not.toContain('--preset');
    await expect(picture).toHaveAttribute('src', new RegExp(`studio-utility-${scheme}-wide`));

    if (isPhone(page)) await page.locator('.home-picker select').selectOption('cupertino');
    else {
      await page.getByRole('radio', { name: 'Studio Utility' }).focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('radio', { name: 'Cupertino' })).toBeChecked();
    }
    await expect(picture).toHaveAttribute('src', new RegExp(`cupertino-${scheme}-wide`));
    await expect(picture).toHaveAttribute('alt', new RegExp(`Cupertino, ${scheme}$`));
    await expect(page).toHaveURL(/\?theme=cupertino$/);
    expect(await command(page)).toContain('init my-app --preset cupertino');

    await page.locator('.home-hero').getByLabel('Start from').selectOption('shop');
    expect(await command(page)).toContain('init my-app --from shop --preset cupertino');
    await page.locator('.home-hero').getByRole('button', { name: 'Copy code' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\s*\\\n\s*/g, ' ')).toMatch(
      /^deno run -A jsr:@netscript\/cli@\S+ init my-app --from shop --preset cupertino\ncd my-app\n/,
    );

    const other = scheme === 'dark' ? 'Light' : 'Dark';
    await page.getByRole('radio', { name: other }).last().check();
    await expect(picture).toHaveAttribute('src', new RegExp(`cupertino-${other.toLowerCase()}-`));
    await page.reload();
    await expect(picture).toHaveAttribute('src', new RegExp(`cupertino-${other.toLowerCase()}-`));
    expect(await command(page)).toContain('--from shop --preset cupertino');
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);

    // The default needs no option.
    await page.locator('.home-hero').getByLabel('Theme').selectOption('studio-utility');
    expect(await command(page)).not.toContain('--preset');
    await expect(page).not.toHaveURL(/theme=/);
  },
);

test('documentation home: an address with unknown choices shows the default', async ({ page }) => {
  await visit(page, '?theme=none&from=%3Cb%3E&scheme=red');
  expect(await command(page)).not.toContain('--');
  await expect(page.locator('[data-theme-picture]')).toHaveAttribute('src', /studio-utility-/);
});

test('documentation home: the starter adds the theme to its command', async ({ page }) => {
  await visit(page, 'starters/shop/');
  const code = page.locator('[data-choices]').first();
  await code.getByLabel('Theme').selectOption('brutal');
  expect((await code.locator('pre').innerText()).replace(/\\\n\s*/g, ''))
    .toMatch(/--from shop --yes\s+--preset brutal/);
});

test('documentation home: each part of NetScript has its mark', async ({ page }) => {
  await visit(page);
  const rows = page.locator('.home-row');
  expect(await rows.count()).toBeGreaterThan(8);
  await expect(rows.locator('> svg:first-child')).toHaveCount(await rows.count());
});

test('documentation home: the pages are complete without a script', async ({ browser }, info) => {
  const { viewport, colorScheme } = info.project.use;
  const context = await browser.newContext({
    baseURL: SITE,
    javaScriptEnabled: false,
    viewport,
    colorScheme,
  });
  try {
    const page = await context.newPage();
    await page.goto('');
    for (const status of ANSWERS) {
      await expect(page.locator(`#answer-panel-${status}`)).toBeVisible();
    }
    await expect(page.locator('.home-answers [role=tablist]')).toBeHidden();
    for (const control of await page.locator('[data-choice]').all()) {
      await expect(control).toBeHidden();
    }
    await expect(page.locator('[data-theme-picture]')).toBeVisible();
    await expect(page.locator('.home-picker__all a')).toBeVisible();
    await expect(page.locator('.home-hero pre')).toContainText('init my-app');
    for (const address of PAGES.slice(1)) {
      await page.goto(address);
      await expect(page.locator(DRAWINGS).or(page.locator('.docs-order')).first()).toBeVisible();
      for (const control of await page.locator('[data-choice]').all()) {
        await expect(control).toBeHidden();
      }
    }
  } finally {
    await context.close();
  }
});
