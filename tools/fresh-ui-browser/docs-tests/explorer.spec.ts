import { expect, test } from '@playwright/test';
import { expectAccessible, preview, setPreviewSize } from './documentation-checks.ts';

test.use({ baseURL: preview });
test.beforeEach(setPreviewSize);

const every = '.explorer__every li a';
const reference = (name: string) => new URL(`reference/${name}/`, preview).pathname;

test('every package shows its place and has working documentation links', async ({ page }) => {
  await page.goto('explore/');
  const links = page.locator(every);
  await expect(links).toHaveCount(54);
  for (const suffix of ['', '-postgres', '-mysql', '-mssql', '-sqlite', '-turso']) {
    const name = 'database-drizzle' + suffix;
    await expect(page.locator(`${every}[aria-label="@netscript/${name}"]`))
      .toHaveAttribute('href', reference(name));
  }
  const packages = await links.evaluateAll((nodes) =>
    nodes.map((node) => ({
      name: node.getAttribute('aria-label')!.replace('@netscript/', ''),
      href: node.getAttribute('href')!,
    }))
  );
  const picker = page.getByLabel('Package', { exact: true });
  const about = page.getByRole('region', { name: 'Selected package' });
  const figure = page.locator('.explorer__figure svg:visible');
  const targets = new Set<string>();
  for (const { name, href } of packages) {
    await picker.selectOption(name);
    await expect(figure).toHaveCount(1);
    await expect(figure).toHaveAttribute('aria-label', name);
    await expect(page.locator(`${every}[aria-current=true]`)).toHaveText(name);
    await expect(about.locator('p')).not.toBeEmpty();
    await expect(about.locator('a').first()).toHaveAttribute('href', href);
    // The heading of each side counts the packages that stand under it.
    const heads = await figure.locator('.explorer__head').allTextContents();
    const counted = heads.reduce((sum, head) => sum + Number(head.match(/\d+$/)?.[0] ?? 0), 0);
    await expect(figure.locator('a')).toHaveCount(counted);
    for (const link of await about.locator('a').all()) {
      targets.add((await link.getAttribute('href'))!);
    }
  }
  for (const path of targets) {
    const url = new URL(path, preview);
    expect(url.origin).toBe(new URL(preview).origin);
    expect(path.startsWith(new URL(preview).pathname)).toBe(true);
    const response = await page.request.get(path);
    expect(response.ok(), path).toBe(true);
    expect(response.url().startsWith(preview), response.url()).toBe(true);
    if (path.includes('#')) {
      expect(await response.text()).toContain(
        'id="' + decodeURIComponent(path.split('#')[1]) + '"',
      );
    }
  }
});

test('the figure, the keyboard and the history of the browser choose a package', async ({ page }) => {
  await page.goto('explore/');
  const picker = page.getByLabel('Package', { exact: true });
  const figure = page.locator('.explorer__figure svg:visible');
  await expect(picker).toHaveValue('service');
  const other = figure.locator('a').first();
  const name = (await other.locator('text').textContent())!;
  await other.click();
  await expect(picker).toHaveValue(name);
  expect(new URL(page.url()).hash).toBe('#' + name);
  await page.goBack();
  await expect(picker).toHaveValue('service');
  // The name that was pressed leaves the figure, so the list of packages takes the focus.
  await figure.locator('a').first().press('Enter');
  await expect(picker).toHaveValue(name);
  await expect(picker).toBeFocused();
  await page.goto('explore/#queue');
  await expect(figure).toHaveAttribute('aria-label', 'queue');
  await expectAccessible(page);
  for (const width of [320, 768, 1101]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(figure).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), String(width))
      .toBe(width);
  }
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the first figure and every package link to the reference', async ({ page }) => {
    await page.goto('explore/');
    await expect(page.getByLabel('Package', { exact: true })).toBeHidden();
    await expect(page.locator('.explorer__figure svg:visible a').first()).toBeVisible();
    await page.locator(`${every}[aria-label="@netscript/queue"]`).click();
    await expect(page).toHaveURL(preview + 'reference/queue/');
  });
});
