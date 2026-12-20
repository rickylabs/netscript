import { expect, type Page, test } from '@playwright/test';
import { chart, dated, openCharts, plotBox, pointAt, SETTINGS } from './support.ts';

/** Two phones, the narrowest chart with room beside a point, and a desktop. */
const WIDTHS = [290, 390, 480, 1240];

test.use({ contextOptions: { reducedMotion: 'reduce' }, viewport: { width: 1300, height: 900 } });

/**
 * Read the first, the middle and the last point of every chart of a page, and tell where the values
 * lie on what they describe or leave the chart.
 */
function misplaced(page: Page): Promise<string[]> {
  return page.evaluate(async (widths) => {
    // The edge of a box can lie on a part of a pixel.
    const EDGE = 0.75;
    const frames = async () => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    };
    const found: string[] = [];
    const main = document.querySelector('main')!;
    const figures = [...document.querySelectorAll<HTMLElement>('.ns-plot')];
    for (const width of widths) {
      // The width of the chart itself, without the padding of the card around it.
      main.style.width = `${
        width + figures[0].parentElement!.offsetWidth - figures[0].offsetWidth
      }px`;
      for (const part of [0, 0.5, 1]) {
        for (const slider of document.querySelectorAll<HTMLInputElement>('[data-part=keys]')) {
          slider.value = String(
            Math.round(Number(slider.min) + (Number(slider.max) - Number(slider.min)) * part),
          );
          slider.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }
        await frames();
        for (const figure of figures) {
          const title = figure.querySelector('[data-part=title]')!.textContent;
          const name = `${title}, ${figure.offsetWidth} px, at ${part}`;
          const outer = figure.getBoundingClientRect();
          const plot = figure.querySelector('[data-part=plot]')!.getBoundingClientRect();
          // The theme `cross` writes the values on the axes of a wide chart.
          const boxes = [...figure.querySelectorAll('[data-part=readout], [data-part=cross] > *')]
            .filter((box) => box.checkVisibility());
          if (!boxes.length) found.push(`${name}: no values`);
          const points = [
            ...figure.querySelectorAll('[data-part=cursor] > [data-part=dot]'),
            ...figure.querySelectorAll('[data-part=marks] [data-part=bar][data-on]'),
            ...figure.querySelectorAll('[data-part=units][data-on] > b'),
          ].map((point) => point.getBoundingClientRect());
          if (!points.length) found.push(`${name}: no point`);
          for (const element of boxes) {
            const box = element.getBoundingClientRect();
            if (
              box.left < outer.left - EDGE || box.right > outer.right + EDGE ||
              box.top < outer.top - EDGE || box.bottom > outer.bottom + EDGE
            ) found.push(`${name}: the values leave the chart`);
            if (width < 480 && box.bottom > plot.top + EDGE) {
              found.push(`${name}: the values lie on the plot`);
            }
            if (width >= 480 && box.width > plot.width * 0.45 + EDGE) {
              found.push(`${name}: the values are ${box.width} px of ${plot.width} px wide`);
            }
            const covers = points.some((point) =>
              point.width && point.height && box.left < point.right - EDGE &&
              box.right > point.left + EDGE && box.top < point.bottom - EDGE &&
              box.bottom > point.top + EDGE
            );
            if (covers) found.push(`${name}: the values cover their point`);
          }
        }
      }
    }
    return found;
  }, WIDTHS);
}

for (const settings of SETTINGS) {
  for (const dir of ['ltr', 'rtl'] as const) {
    test(`the values never lie on their point with "${settings}", ${dir}`, async ({ page }) => {
      for (const name of ['time', 'spread', 'long names', 'hard']) {
        await openCharts(page, { page: name, settings, dir });
        expect(await misplaced(page), name).toEqual([]);
      }
    });
  }
}

test('a long name is complete in the key and in the table', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await openCharts(page, { page: 'long names' });
  const figure = chart(page, 'Invitations, line');
  const name = 'Invitations that the members of the engineering department at Acme have sent';
  await pointAt(page, figure, 0.4);
  const readout = figure.locator('[data-part=readout]');
  await expect(readout.locator('dt').first()).toHaveText(name);
  const cut = (text: Element) => text.scrollWidth > text.clientWidth;
  expect(await readout.locator('dt > bdi').first().evaluate(cut)).toBe(true);
  expect(await figure.locator('[data-part=key] > bdi').first().evaluate(cut)).toBe(false);
  await page.mouse.move(2, 2);
  await figure.locator('summary').click();
  expect(await figure.locator('thead bdi').nth(1).evaluate(cut)).toBe(false);
});

test('in a narrow chart, the values take the place of the key', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, stack');
  const key = figure.locator('[data-part=legend]');
  await pointAt(page, figure, 0.4);
  await expect(figure.locator('[data-part=readout]')).toHaveText(
    dated('^Wed 13 MayGuests\\d+Members\\d+Total\\d+$'),
  );
  await expect(key).toHaveCSS('opacity', '0');
  await page.mouse.move(2, 2);
  await expect(key).toHaveCSS('opacity', '1');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a tap on the key behind the values brings the key back', async ({ page }) => {
    await openCharts(page, { page: 'time' });
    const figure = chart(page, 'Invitations, line');
    const plot = await plotBox(figure);
    const key = (await figure.locator('[data-part=key]').first().boundingBox())!;
    await page.touchscreen.tap(plot.x + plot.width * 0.6, plot.y + plot.height / 2);
    await expect(figure).toHaveAttribute('data-state', 'inspecting');
    await page.touchscreen.tap(key.x + key.width / 2, key.y + key.height / 2);
    await expect(figure).toHaveAttribute('data-state', 'idle');
    await expect(figure.getByRole('checkbox', { name: 'Sent' })).toBeChecked();
  });
});
