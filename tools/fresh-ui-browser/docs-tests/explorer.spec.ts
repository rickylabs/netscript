import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
test.use({
  baseURL: process.env.DOCUMENTATION_BASE_URL || `http://127.0.0.1:${port}/netscript/next/preview/`,
});
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function expectSquareCorners(page: Page) {
  const rounded = await page.locator('.explorer, .explorer *').evaluateAll((elements) =>
    elements.flatMap((element) => {
      if (element.matches('.key i.dot')) return [];
      const style = getComputedStyle(element);
      const corners = [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomLeftRadius,
        style.borderBottomRightRadius,
      ];
      const curvedRect = element instanceof SVGRectElement &&
        (element.rx.baseVal.value > 0 || element.ry.baseVal.value > 0 ||
          parseFloat(style.getPropertyValue('rx')) > 0 ||
          parseFloat(style.getPropertyValue('ry')) > 0);
      const misplacedCircle = element instanceof SVGCircleElement &&
        !element.closest('svg[aria-label="Network graph"]');
      return curvedRect || misplacedCircle || corners.some((r) => r !== '0px')
        ? [{ element: element.outerHTML.slice(0, 140), corners }]
        : [];
    })
  );
  expect(rounded, page.url()).toEqual([]);
}

async function expectClearLabels(page: Page, selector: string) {
  const overlaps = await page.locator(selector).evaluateAll((labels) => {
    const boxes = labels.map((label) => label.getBoundingClientRect());
    return boxes.flatMap((a, i) =>
      boxes.flatMap((b, j) =>
        j > i && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom
          ? [[labels[i].textContent, labels[j].textContent]]
          : []
      )
    );
  });
  expect(overlaps).toEqual([]);
}

async function audit(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);
  await expectSquareCorners(p);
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
  await expect(page.getByRole('link', { name: 'Open Call services in process →' })).toBeVisible();
  if (!phone) {
    await expect(page.locator('.transport')).toHaveText('in process');
    await expectClearLabels(page, '.transport, .plate, .well');
  }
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
  await expect(page.getByText('49 on map', { exact: false })).toBeVisible();
  if (!phone) {
    await expect(page.locator('svg [aria-label^="@netscript/"]')).toHaveCount(49);
    await button(page, '@netscript/database-drizzle').click();
    await expect(page.locator('.inspector h2')).toHaveText('database-drizzle');
    await button(page, '@netscript/service').click();
    await expect(page.locator('.inspector h2')).toHaveText('service');
    await expect(page.locator('.inside')).toHaveCSS('max-height', 'none');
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
    await expectClearLabels(page, 'svg .caption, svg .cluster-name');
    await expect(page.locator('.neighbors dd').first()).toHaveText('None');
    await page.setViewportSize({ width: 1024, height: 1100 });
  }
  await audit(page);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: /Find a package/ });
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
  await search.fill('plugin-workers');
  await expect(page.locator('#hit1')).toBeVisible();
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', 'hit1');
  await expect(page.getByRole('listbox').getByRole('option', { selected: true })).toHaveId('hit1');
  await audit(page);
  await search.press('ArrowUp');
  await search.fill('createInProcessTransport');
  await expect(page.locator('#hit0')).toContainText('createInProcessTransport');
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
  await expect(page.locator('.disclosure')).toContainText('Curated reading order');
  if (page.viewportSize()!.width !== 390) {
    const crossed = await page.locator('.intent').evaluate((label) => {
      const box = label.getBoundingClientRect();
      return [...label.closest('svg')!.querySelectorAll<SVGPathElement>('.wire')].some((wire) => {
        const matrix = wire.getScreenCTM()!;
        const length = wire.getTotalLength();
        for (let at = 0; at < length; at += 2) {
          const { x, y } = wire.getPointAtLength(at).matrixTransform(matrix);
          if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true;
        }
        return false;
      });
    });
    expect(crossed).toBe(false);
    await button(page, 'Zoom in').click();
    await expect(page.locator('.zoom')).toContainText('120%');
    await button(page, 'Reset').click();
  }
  await button(page, 'List').click();
  await expect(page.locator('.disclosure')).toContainText('recorded find_guidance ranking');
  await audit(page);
  await page.locator('.ranking button').first().click();
  await expect(page.locator('aside h2')).toHaveText('Background jobs');
  await button(page, 'View MCP response').click();
  await expect(button(page, 'Close')).toBeFocused();
  await audit(page);
  const raw = JSON.parse(await page.locator('.raw pre').innerText());
  expect(raw.recommendations.length).toBeLessThanOrEqual(5);
  expect(raw.intent).toContain('polyglot');
  await button(page, 'Close').click();
  await expect(button(page, 'View MCP response')).toBeFocused();
  await page.getByLabel('Guidance query').fill('rendererfunctionresponse');
  await button(page, 'Run').click();
  await expect(page.locator('.ranking button').first()).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(page.locator('aside h2')).toHaveText('Run a polyglot task');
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
  await page.getByRole('combobox', { name: /Find a package/ }).fill('plugin-workers');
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

test('repeated show parameters survive placement and selection changes', async ({ page }) => {
  await page.goto('explore/?show=plugin-auth&show=telemetry&show=plugin-auth');
  await page.locator('[data-hydrated]').waitFor();
  await button(page, 'Separate').click();
  await button(page, 'Members service').click();
  expect(new URL(page.url()).searchParams.getAll('show')).toEqual(['telemetry,plugin-auth']);
  await expect(page.locator('.inspector h2')).toHaveText('Members service');
  await button(page, 'System map').click();
  await expect(page.locator('.inspector h2')).toHaveText('service');
  await expect(page.locator('.legend')).toContainText('1 reference-only');
  await audit(page);
});

test('the platform shortcut and network controls fit between breakpoints', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
  );
  await page.goto('explore/?scale=network&node=service');
  await expect(page.locator('.explorer kbd')).toHaveText('⌘K');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1161, 1321]) {
    await page.setViewportSize({ width, height: 1000 });
    const overflowing = await page.locator(
      '.explorer .controls, .explorer .controls > *, .segments button',
    )
      .evaluateAll((controls) =>
        controls.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent)
      );
    expect(overflowing, String(width)).toEqual([]);
  }
});
