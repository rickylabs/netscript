/** The site of `apps/docs`: every page, the sheets of a phone, the keyboard and the theme switch. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const SITE = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
const GUIDE = 'guides/apis/define-a-contract/';
const CONTENTS = new URL('../../../docs/content/_data/contents.json', import.meta.url);

interface ContentsFile {
  readonly sections: readonly { groups: readonly { pages: readonly string[] }[] }[];
}

const contents = JSON.parse(readFileSync(CONTENTS, 'utf8')) as ContentsFile;
const PAGES = [
  '',
  ...contents.sections.flatMap(({ groups }) => groups.flatMap(({ pages }) => pages))
    .map((key) => `${key}/`),
];
const SHEETS = [
  { name: 'Menu', place: 'site-links' },
  { name: 'On this page', place: 'on-this-page' },
];

test.use({ baseURL: SITE });

async function visit(page: Page, address: string): Promise<void> {
  expect((await page.goto(address))?.status(), address).toBe(200);
  await page.evaluate(() => document.fonts.ready);
}

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
  ).toEqual([]);
}

/** The elements that reach over the right edge, which would make the page scroll sideways. */
function tooWide(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
      ? []
      : [...document.querySelectorAll('body *')]
        .filter((element) => element.getBoundingClientRect().right > innerWidth)
        .map((element) => `${element.tagName}.${element.className}`)
  );
}

const focusIsIn = (sheet: Locator): Promise<boolean> =>
  sheet.evaluate((element) => element.contains(document.activeElement));

for (const address of PAGES) {
  test(`documentation: /${address} has no axe finding and does not scroll sideways`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await visit(page, address);
    await expect(page.locator('h1')).toHaveCount(1);
    await expectAccessible(page);
    expect(await tooWide(page)).toEqual([]);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await tooWide(page), 'at 320 px').toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('documentation: the skip link leads to the content', async ({ page }) => {
  await visit(page, GUIDE);
  await page.keyboard.press('Tab');
  const link = page.getByRole('link', { name: 'Skip to the content' });
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test('documentation: the page and its section are marked', async ({ page }) => {
  await visit(page, GUIDE);
  const width = page.viewportSize()?.width ?? 0;
  if (width < 768) await page.getByRole('link', { name: 'Menu' }).click();
  await expect(page.locator('[aria-current="page"]:visible')).toHaveText([
    'Define a contract operation',
  ]);
  await expect(page.getByRole('link', { name: 'Guides' }).and(page.locator('[aria-current]')))
    .toBeVisible();
});

for (const { name, place } of SHEETS) {
  test(`documentation: the sheet "${name}" opens, closes and keeps the focus`, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) > 767, 'A wide screen shows the lists in the page');
    await visit(page, GUIDE);
    const link = page.getByRole('link', { name });
    const sheet = page.getByRole('dialog', { name });

    await link.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await expect(link).toHaveAttribute('aria-expanded', 'true');
    expect(await focusIsIn(sheet)).toBe(true);
    await expectAccessible(page);

    // The page behind the sheet is inert, so each stop is in the sheet or outside the document.
    for (let stop = 0; stop < 30; stop++) {
      await page.keyboard.press('Tab');
      const left = await sheet.evaluate((element) =>
        document.activeElement !== document.body && !element.contains(document.activeElement)
      );
      expect(left, `stop ${stop}`).toBe(false);
    }

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(link).toBeFocused();
    await expect(link).toHaveAttribute('aria-expanded', 'false');

    await link.click();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    await expect(link).toBeFocused();
  });

  test(
    `documentation: the link "${name}" leads to a list without a script`,
    async ({ browser }, info) => {
      test.skip((info.project.use.viewport?.width ?? 0) > 767, 'A wide screen shows the lists');
      const context = await browser.newContext({
        baseURL: SITE,
        javaScriptEnabled: false,
        viewport: info.project.use.viewport,
      });
      try {
        const page = await context.newPage();
        await page.goto(GUIDE);
        await page.getByRole('link', { name }).first().click();
        await expect(page).toHaveURL(new RegExp(`#${place}$`));
        await expect(page.locator(`#${place}`)).toBeInViewport();
        await expect(page.locator(`#${place} a:visible`).first()).toBeVisible();
      } finally {
        await context.close();
      }
    },
  );
}

test('documentation: a tap outside and a chosen section close the sheet', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) > 767, 'A wide screen shows the lists in the page');
  await visit(page, GUIDE);
  const sheet = page.getByRole('dialog', { name: 'On this page' });
  await page.getByRole('link', { name: 'On this page' }).click();
  await page.mouse.click(20, 20);
  await expect(sheet).toBeHidden();

  await page.getByRole('link', { name: 'On this page' }).click();
  await sheet.getByRole('link', { name: 'Deployment order' }).click();
  await expect(sheet).toBeHidden();
  const heading = page.getByRole('heading', { name: 'Deployment order' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test('documentation: the theme switch keeps its choice', async ({ page }, info) => {
  const { colorScheme, viewport } = info.project.use;
  const other = colorScheme === 'dark' ? 'light' : 'dark';
  const root = page.locator('html');
  await visit(page, GUIDE);
  await expect(root).toHaveAttribute('data-scheme', colorScheme ?? 'light');
  const isPhone = (viewport?.width ?? 0) < 768;
  if (isPhone) {
    await page.getByRole('link', { name: 'Menu' }).click();
    await expect(page.getByRole('radio', { name: 'System' })).toBeChecked();
    await page.getByRole('radio', { name: other === 'dark' ? 'Dark' : 'Light' }).check();
  } else await page.getByRole('button', { name: 'Switch between light and dark' }).click();
  await expect(root).toHaveAttribute('data-scheme', other);
  await page.reload();
  await expect(root).toHaveAttribute('data-scheme', other);
});

test('documentation: the copy button copies the code and says so', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await visit(page, 'reference/cli/service-add/');
  await page.getByRole('button', { name: 'Copy code' }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText()))
    .toBe('netscript service add --name members');
});
