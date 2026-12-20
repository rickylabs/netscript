import { expect, test } from '@playwright/test';
import { labelsOnData } from './labels.ts';
import { chart, dated, openCharts, pointAt, SETTINGS } from './support.ts';

/** From a small phone to a wide desktop. */
const WIDTHS = Array.from({ length: 20 }, (_, i) => 290 + i * 50);

test.use({ contextOptions: { reducedMotion: 'reduce' }, viewport: { width: 1280, height: 900 } });

for (const dir of ['ltr', 'rtl'] as const) {
  for (const name of ['time', 'spread', 'marks']) {
    test(`no text lies on data on the page "${name}", ${dir}`, async ({ page }) => {
      await openCharts(page, { page: name, dir });
      expect(await labelsOnData(page, WIDTHS)).toEqual([]);
    });
  }

  test(`no text lies on data with the settings of any theme, ${dir}`, async ({ page }) => {
    for (const settings of SETTINGS) {
      await openCharts(page, { page: 'time', settings, dir });
      expect(await labelsOnData(page, [290, 390, 640, 1240]), settings).toEqual([]);
      await openCharts(page, { page: 'marks', settings, dir });
      expect(await labelsOnData(page, [290, 390, 640, 1240]), settings).toEqual([]);
    }
  });
}

test('the label of the marked value steps back while a reader looks at another one', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, bars');
  const label = figure.locator('[data-part=marked]');
  /** The place of the label in its chart. */
  const place = () =>
    label.evaluate((element) => {
      const [own, root] = [element, element.closest('.ns-plot')!].map((part) =>
        part.getBoundingClientRect()
      );
      return [own.left - root.left, own.top - root.top, root.height];
    });
  await expect(label).toHaveText(dated('^53 Tue 26 May$'));
  await expect(label).toHaveCSS('opacity', '1');
  const before = await place();
  await pointAt(page, figure, 0.3);
  await expect(figure.locator('[data-part=readout]')).toBeVisible();
  await expect(label).toHaveCSS('opacity', '0');
  expect(await place()).toEqual(before);
  await page.mouse.move(2, 2);
  await expect(label).toHaveCSS('opacity', '1');
});

test('a label above the plot has a line down to its mark', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  // The column behind a pill is as high as the plot, so the label stands above it.
  const gap = await chart(page, 'Invitations, pills').evaluate((root) => {
    const marked = root.querySelector('[data-part=marked]')!;
    const line = getComputedStyle(marked, '::before');
    const plot = root.querySelector('[data-part=plot]')!.getBoundingClientRect();
    const strong = root.querySelector('[data-part=bar]:not([data-dim])')!.getBoundingClientRect();
    const text = marked.firstElementChild!.getBoundingClientRect();
    return {
      toBar: strong.top - (plot.bottom - Number.parseFloat(line.bottom)),
      toPlot: plot.top - text.bottom,
    };
  });
  expect(gap.toBar).toBeCloseTo(8, 0);
  expect(gap.toPlot).toBeCloseTo(8, 0);
});
