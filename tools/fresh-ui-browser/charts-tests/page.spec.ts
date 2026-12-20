import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { chart, dated, openCharts, pointAt, SETTINGS } from './support.ts';

const PAGES = ['theme', 'time', 'spread', 'marks', 'states'];

for (const settings of SETTINGS) {
  test(`the first render equals the HTML of the server with "${settings}"`, async ({ page }) => {
    for (const name of PAGES) {
      await openCharts(page, { page: name, settings });
      await expect(page.locator('html'), name).toHaveAttribute('data-different', '');
    }
  });
}

test('a chart in an island gets the settings, the language and the time zone', async ({ page }) => {
  await openCharts(page, { page: 'theme', settings: 'hatch' });
  await expect(chart(page, 'Invitations')).toHaveRole('figure');
  await expect(chart(page, 'Invitations')).toHaveAccessibleName('Invitations');
  await expect(chart(page, 'Invitations')).toHaveAttribute('data-form', 'diff');
  await expect(chart(page, 'Time until an answer')).toHaveAttribute('data-form', 'curve');
  // Midnight in UTC is 2 o'clock in Zurich, so the day stays the same. The order is British.
  await expect(chart(page, 'Invitations').locator('[data-part=marked]')).toHaveText(
    dated('^53 Tue 26 May$'),
  );
});

for (const theme of ['light', 'dark'] as const) {
  for (const name of PAGES) {
    test(`axe finds nothing on the page "${name}" in the ${theme} theme`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const settings of name === 'theme' ? SETTINGS : ['plain']) {
        await openCharts(page, { page: name, theme, settings });
        const { violations } = await new AxeBuilder({ page }).include('main').analyze();
        const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html)}`);
        expect(found, settings).toEqual([]);
      }
    });
  }
}

test('forced colours keep the marks and their outlines', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await openCharts(page, { page: 'time' });
  const system = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.cssText = 'color: CanvasText; background: Highlight; forced-color-adjust: none';
    const { color, backgroundColor } = getComputedStyle(probe);
    probe.remove();
    return [color, backgroundColor];
  });
  const figure = chart(page, 'Invitations, stack');
  const fills = await figure.locator('[data-part=bar]').evaluateAll((bars) => [
    ...new Set(bars.map((bar) => getComputedStyle(bar).backgroundColor)),
  ]);
  expect(fills).toEqual(system);
  const track = chart(page, 'Invitations, pills').locator('[data-part=track]').first();
  expect(await track.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');
});

test.describe('without a script', () => {
  test.use({ javaScriptEnabled: false });

  test('a chart is complete and shows no control that does nothing', async ({ page }) => {
    await openCharts(page, { page: 'marks' }, false);
    const figure = page.locator('.ns-plot').nth(1);
    await expect(figure.locator('[data-part=line]').first()).toBeVisible();
    await expect(figure.locator('[data-part=strip] [data-part=bar]').first()).toBeVisible();
    await expect(page.locator('.ns-plot input, .ns-plot [data-part=pause]')).toHaveCount(0);
    await expect(figure.locator('[data-part=marked]')).toContainText(dated('Sun 31 May'));
    await figure.locator('summary').click();
    await expect(figure.locator('tbody tr').first()).toBeVisible();
  });
});

test('without anchor positioning, the value stands inside the plot', async ({ page }) => {
  await page.addInitScript(() => {
    CSS.supports = () => false;
  });
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, line');
  for (const part of [0.1, 0.45, 0.55, 0.95]) {
    await pointAt(page, figure, part);
    await expect(figure).toHaveAttribute('data-state', 'inspecting');
    const [readout, plot] = await Promise.all(
      ['readout', 'plot'].map((name) => figure.locator(`[data-part=${name}]`).boundingBox()),
    );
    expect(readout!.x, `at ${part}`).toBeGreaterThanOrEqual(plot!.x - 1);
    expect(readout!.x + readout!.width, `at ${part}`)
      .toBeLessThanOrEqual(plot!.x + plot!.width + 1);
  }
});

test('two charts that nothing tells apart give a warning in development', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });
  await openCharts(page, { page: 'twice', development: '' });
  await expect.poll(() => warnings.length).toBeGreaterThan(0);
  expect(warnings[0]).toMatch(
    /^\[@netscript\/charts\] "Invitations": Another chart of this page has the same id "\w+", so /,
  );
  expect(warnings[0]).toContain('Give each of the two charts its own property id.');
  // Every other page has ids that differ.
  for (const name of PAGES) {
    await openCharts(page, { page: name });
    const repeated = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id);
      return ids.filter((id, i) => ids.indexOf(id) !== i);
    });
    expect(repeated, name).toEqual([]);
  }
});
