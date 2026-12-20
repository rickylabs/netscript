import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
test.use({
  baseURL: process.env.DOCUMENTATION_BASE_URL || `http://127.0.0.1:${port}/netscript/next/preview/`,
});
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function audit(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);
  const stripes = await p.locator('.explorer *').evaluateAll((nodes) =>
    nodes.filter((node) => {
      const style = getComputedStyle(node);
      const sides = [
        style.borderLeftWidth,
        style.borderTopWidth,
        style.borderBottomWidth,
        style.borderRightWidth,
      ].map((n) => parseFloat(n));
      return parseFloat(style.borderRadius) > 0 && Math.max(...sides) > 1 &&
        new Set(sides).size > 1;
    }).map((node) => node.outerHTML.slice(0, 100))
  );
  expect(stripes).toEqual([]);
  const { violations } = await new AxeBuilder({ page: p }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])])).toEqual(
    [],
  );
}
test('read, select, compare and share a path', async ({ page }) => {
  const phone = page.viewportSize()!.width === 390;
  if (!phone) await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto('explore/');
  await expect(page.locator('[data-hydrated]')).toBeVisible();
  await audit(page);
  await button(page, 'Separate').click();
  await expect(page.getByText("{ kind: 'http' }")).toBeVisible();
  await button(page, 'Members service').click();
  await expect(page.getByText('Key exports')).toBeVisible();
  await button(page, phone ? 'calls HTTP' : 'SDK client calls Members service').click();
  await expect(page.getByText('What can fail')).toBeVisible();
  await expect(page).toHaveURL(/view=system&scale=path&path=service-placement/);
  await page.reload();
  await expect(page.getByText("{ kind: 'http' }")).toBeVisible();
  await button(page, 'Inside the web app').click();
  await page.getByLabel('Scenario').selectOption('polyglot-task');
  await expect(page.getByText('Key exports')).toBeVisible();
  await button(page, 'System map').click();
  await expect(page.getByText('48 on map', { exact: false })).toBeVisible();
  if (!phone) {
    await expect(page.locator('svg [aria-label^="@netscript/"]')).toHaveCount(48);
    await button(page, '@netscript/service').click();
    await page.getByRole('button', { name: /Expand second hop/ }).click();
    await page.getByLabel('Package imports').check();
  }
  await audit(page);
  await button(page, 'Network graph').click();
  await page.getByLabel('Scenario').selectOption('durable-ai-chat');
  if (!phone) {
    await button(page, 'Zoom in').click();
    await expect(page.getByText('120%', { exact: false })).toBeVisible();
    await button(page, 'Reset').click();
    const collisions = await page.locator('svg .caption').evaluateAll((labels) => {
      const boxes = labels.map((label) => label.getBoundingClientRect());
      return boxes.filter((a, i) =>
        boxes.slice(i + 1).some((b) =>
          a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom
        )
      );
    });
    expect(collisions).toEqual([]);
    await page.setViewportSize({ width: 1024, height: 1100 });
  }
  await audit(page);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: /Find a package/ });
  await expect(search).toBeFocused();
  for (
    const term of [
      'defineTask',
      'memberOfAny',
      'plugin-workers',
      'netscript compile',
      'durable chat',
      'createInProcessTransport',
    ]
  ) {
    await search.fill(term);
    await expect(page.locator('.results').getByText(term, { exact: false }).first()).toBeVisible();
  }
  await search.press('ArrowDown');
  await search.press('ArrowUp');
  await search.press('Enter');
  await expect(page.locator('aside h2')).toHaveText('createInProcessTransport');
  const link = page.getByRole('link', { name: /Open reference/ });
  await expect(link).toHaveAttribute(
    'href',
    /reference\/sdk\/in-process\/#createinprocesstransport$/,
  );
  await link.click();
  await expect(page.locator('#createinprocesstransport')).toBeVisible();
});
test('recorded guidance, linked sections, raw response and low confidence', async ({ page }) => {
  await page.goto('explore/');
  await page.locator('[data-hydrated]').waitFor();
  await button(page, 'MCP guidance').click();
  await expect(page.locator('aside h2')).toHaveText('Run a polyglot task');
  await audit(page);
  await expect(page.locator('blockquote')).toHaveCSS('border-top-left-radius', '0px');
  await button(page, 'List').click();
  await page.locator('.ranking button').first().click();
  await expect(page.locator('aside h2')).toHaveText('Background jobs');
  await button(page, 'View MCP response').click();
  const raw = JSON.parse(await page.locator('.raw pre').innerText());
  expect(raw.recommendations.length).toBeLessThanOrEqual(5);
  expect(raw.intent).toContain('polyglot');
  await button(page, 'Close').click();
  await page.getByLabel('Guidance query').fill('zzzxxyyzz');
  await button(page, 'Run').click();
  await expect(page.getByText(/Low confidence/)).toBeVisible();
  await audit(page);
  await button(page, 'Look up exported symbols').click();
  await expect(page.getByText('Key exports')).toBeVisible();
});

test('all scenarios and real plugin contributions survive a visit by URL', async ({ page }) => {
  if (page.viewportSize()!.width !== 390) await page.setViewportSize({ width: 1024, height: 1100 });
  await page.goto('explore/?view=system&scale=path&path=plugin-contributions');
  await expect(page.getByLabel('Scenario')).toHaveValue('plugin-contributions');
  await audit(page);
  await page.getByLabel('Scenario').selectOption('auth-directory');
  await expect(page.locator('aside')).toContainText('@netscript/plugin-auth');
  await page.getByRole('textbox', { name: /Find a package/ }).fill('plugin-workers');
  await page.locator('.results button').filter({ hasText: /@netscript\/plugin-workersPlugin$/ })
    .first().click();
  await page.getByText(/^Plugin contributions \(/).click();
  await page.getByRole('button', { name: /Background Processor \/ workers-scheduler/ }).first()
    .click();
  await expect(page.locator('aside h2')).toContainText('workers-scheduler');
  await page.reload();
  await expect(page.locator('aside h2')).toContainText('workers-scheduler');
  await expect(page.getByRole('link', { name: /Open contribution/ })).toHaveAttribute(
    'href',
    /plugins\/workers\/src\/public\/mod.ts#L\d+$/,
  );
});
