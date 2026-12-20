/** The home page, the first starter and the first concept of `apps/docs`. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const SITE = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const PAGES = ['', 'starters/shop/', 'concepts/durability/'];
/** The sizes of a drawing that the reader sees. */
const DRAWINGS = '.docs-figure svg[role=img]:visible, .home svg[role=img]:visible';

test.use({ baseURL: SITE });

async function visit(page: Page, address = ''): Promise<void> {
  expect((await page.goto(address))?.status(), address).toBe(200);
  await page.evaluate(() => document.fonts.ready);
}

// Chart points and rings encode data. Create illustrates the radius of other themes.
async function expectSquareCorners(page: Page): Promise<void> {
  const rounded = await page.locator('body *').evaluateAll((elements) =>
    elements.flatMap((element) => {
      if (
        element.matches(
          '[data-chart] i:is([data-part=dot],[data-part=point],[data-part=was]), ' +
            '[data-form=ring] span[data-part=part], .ns-thumb i, span.ns-corner',
        )
      ) return [];
      const style = getComputedStyle(element);
      const corners = [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomLeftRadius,
        style.borderBottomRightRadius,
      ];
      return corners.some((corner) => corner.split(' ').some((r) => parseFloat(r) > 0))
        ? [{ element: element.outerHTML.slice(0, 150), corners }]
        : [];
    })
  );
  expect(rounded, page.url() + ' at ' + page.viewportSize()?.width + 'px').toEqual([]);
}

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
  ).toEqual([]);
}

for (const address of PAGES) {
  test(`documentation home: /${address} fits each width`, async ({ page }) => {
    await visit(page, address);
    for (const width of [1440, 1200, 1024, 768, 360, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expectSquareCorners(page);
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
    await expect(page.locator('.example:visible')).toHaveCount(4);
    await expect(page.locator('.path:visible')).toHaveCount(5);
    await expect(page.locator('.home-hero pre').first()).toContainText('init my-app');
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

test(
  'documentation home: frame, placement, explorer paths and checked examples',
  async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const phone = info.project.use.viewport?.width === 390;
    const scheme = info.project.use.colorScheme;
    for (const width of phone ? [390] : [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page);
      await expectSquareCorners(page);
      const folder = process.env.DOCS_HOME_SCREENSHOTS;
      if (folder) {
        await page.screenshot({
          path: `${folder}/${scheme}-${width}.png`,
          fullPage: true,
        });
      }
      await expectAccessible(page);
      const header = page.locator('.docs-header');
      await expect(header.locator('select')).toHaveValue(/next\/preview\/$/);
      if (width < 1200) await header.getByRole('link', { name: 'Menu' }).click();
      const nav = width < 1200 ? page.locator('#menu') : header.locator('.docs-header__inner');
      await expect(nav.locator('.docs-sections:visible a')).toHaveText([
        'Guides',
        'Architecture',
        'Explorer',
        'Reference',
        'Benchmarks',
        'Themes',
      ]);
      if (width < 1200) {
        await expectAccessible(page);
        await page.keyboard.press('Escape');
      }
      const actions = page.locator('.actions a.docs-raised');
      await expect(actions).toHaveCount(2);
      await expect(page.locator('.actions [data-primary]')).toHaveCount(1);
      for (const button of await actions.all()) {
        await expect(button).toHaveCSS('width', '3px', { pseudo: 'before' });
        await button.hover();
        await expect(button).toHaveCSS('height', '6px', { pseudo: 'after' });
      }
      const command = page.locator('.home-hero > div .home-command');
      await command.getByRole('button').click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
        'deno run -A jsr:@netscript/cli init my-app',
      );
      const caller = page.locator('.caller code');
      const before = await caller.boundingBox();
      await page.getByRole('tab', { name: 'Separate', exact: true }).click();
      expect(await caller.boundingBox()).toEqual(before);
      const placement = page.locator('.placement [role=tabpanel]:visible');
      await expect(placement).toContainText('HTTP');
      await expect(placement.locator('pre')).toHaveText('deno task build');
      await page.keyboard.press('ArrowLeft');
      await expect(placement).toContainText('In process');
      await expect(placement.locator('pre')).toContainText('NETSCRIPT_UNIFIED_SERVICES=members');
      await expect(page.getByRole('link', { name: 'See what changes' })).toHaveAttribute(
        'href',
        /explore\/\?path=service-placement&edge=sdk-service$/,
      );
      for (
        const [area, items] of [
          ['explorer', [
            'service-placement',
            'polyglot-task',
            'durable-ai-chat',
            'plugin-contributions',
            'auth-directory',
          ]],
          ['examples', ['createInProcessTransport', 'defineTask', 'defineAiTool', 'definePlugin']],
        ] as const
      ) {
        const section = page.locator('.home-section.' + area);
        const active = section.locator('[role=tabpanel]:visible');
        for (const [index, item] of items.entries()) {
          if (phone) await section.locator('select').selectOption({ index });
          else await section.getByRole('tab').nth(index).click();
          await expect(active).toHaveCount(1);
          if (area === 'explorer') {
            await expect(active.locator('.path a')).toHaveCount(7);
            for (const [i, scale] of ['path', 'map', 'network'].entries()) {
              await expect(active.locator('.views a').nth(i)).toHaveAttribute(
                'href',
                new URL(SITE).pathname + 'explore/?view=system&scale=' + scale + '&path=' + item,
              );
            }
          } else {
            await expect(active.locator('pre')).toContainText(item);
            await section.getByRole('button', { name: 'Copy code' }).click();
            await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
              await active.locator('code').textContent(),
            );
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        }
      }
    }
  },
);

test('documentation home: deep links and theme aliases keep state under the deployment base', async ({ page }) => {
  await visit(page);
  await page.getByRole('link', { name: 'See what changes' }).click();
  await page.reload();
  await expect(page.locator('h1')).toHaveText('System explorer');
  await expect(page).toHaveURL(SITE + 'explore/?path=service-placement&edge=sdk-service');
  await page.goto('themes/?theme=studio-utility#preview');
  await expect(page).toHaveURL((url) =>
    url.pathname === new URL('create/', SITE).pathname &&
    url.searchParams.get('theme') === 'studio-utility' && url.hash === '#preview'
  );
});

test('documentation home: the starter adds the theme to its command', async ({ page }) => {
  await visit(page, 'starters/shop/');
  const code = page.locator('[data-choices]').first();
  await code.getByLabel('Theme').selectOption('brutal');
  expect((await code.locator('pre').innerText()).replace(/\\\n\s*/g, ''))
    .toMatch(/--from shop --yes\s+--preset brutal/);
});

test(
  'documentation home: shared header fits the dashboard, theme builder and reference',
  async ({ page }, info) => {
    for (const width of info.project.use.viewport?.width === 390 ? [390] : [1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ['benchmarks/', 'create/', 'reference/']) {
        await visit(page, path);
        const header = page.locator('.docs-header');
        await expect(header).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(width);
        if (width < 1200) await header.getByRole('link', { name: 'Menu' }).click();
        const nav = width < 1200 ? page.locator('#menu') : header.locator('.docs-header__inner');
        await expect(nav.locator('.docs-sections a:visible')).toHaveCount(6);
        await expect(nav.locator('.docs-sections [aria-current]:visible')).toHaveCSS(
          'border-bottom-width',
          '3px',
        );
        await expectSquareCorners(page);
      }
    }
  },
);
