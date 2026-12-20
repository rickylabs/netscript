import { expect, type Page, test } from '@playwright/test';
import { chart, dated, openCharts, plotBox, pointAt, SETTINGS } from './support.ts';

/** Two phones, the narrowest chart with room beside a point, and a desktop. */
const WIDTHS = [290, 390, 480, 1240];

test.use({
  contextOptions: { reducedMotion: 'reduce' },
  viewport: { width: 1300, height: 900 },
});

/**
 * The places of the pinned point and of the point under the pointer, as a share of the rows. Two
 * of them compare the points, so each value also has its change.
 */
const READINGS = [[null, 0], [null, 0.5], [null, 1], [0, 1], [1, 0]] as const;

/**
 * Read single points and comparisons in every chart of a page, and tell where the values lie on
 * what they describe, leave the chart, or leave the card that they stand in.
 */
async function misplaced(page: Page): Promise<string[]> {
  // The control that reads the points comes after the first paint.
  await expect(page.locator('.ns-plot:not(:has([data-part=keys]))')).toHaveCount(0);
  return await page.evaluate(async ({ widths, readings }) => {
    // The edge of a box can lie on a part of a pixel.
    const EDGE = 0.75;
    const frames = async () => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    };
    const inside = (box: DOMRect, outer: DOMRect) =>
      box.left >= outer.left - EDGE && box.right <= outer.right + EDGE &&
      box.top >= outer.top - EDGE && box.bottom <= outer.bottom + EDGE;
    const overlap = (one: DOMRect, other: DOMRect) =>
      one.left < other.right - EDGE && one.right > other.left + EDGE &&
      one.top < other.bottom - EDGE && one.bottom > other.top + EDGE;
    /** The box of a text, also where the text is larger than its element. */
    const textBox = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect();
    };
    const found: string[] = [];
    const main = document.querySelector('main')!;
    const figures = [...document.querySelectorAll<HTMLElement>('.ns-plot')];
    const sliders = [
      ...document.querySelectorAll<HTMLInputElement>('[data-part=keys]'),
    ];
    const press = (key: string) => {
      for (const slider of sliders) {
        slider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
    };
    const go = (part: number) => {
      for (const slider of sliders) {
        slider.value = String(
          Math.round(
            Number(slider.min) +
              (Number(slider.max) - Number(slider.min)) * part,
          ),
        );
        slider.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
      return frames();
    };
    for (const width of widths) {
      // The width of the chart itself, without the padding of the card around it.
      main.style.width = `${
        width + figures[0].parentElement!.offsetWidth - figures[0].offsetWidth
      }px`;
      for (const [pin, part] of readings) {
        press('Escape');
        if (pin !== null) {
          await go(pin);
          press('Enter');
          await frames();
        }
        await go(part);
        for (const figure of figures) {
          const title = figure.querySelector('[data-part=title]')!.textContent;
          const name = `${title}, ${figure.offsetWidth} px, at ${part}${
            pin === null ? '' : ` since ${pin}`
          }`;
          const outer = figure.getBoundingClientRect();
          const plot = figure.querySelector('[data-part=plot]')!
            .getBoundingClientRect();
          // The theme `cross` writes the values on the axes of a wide chart.
          const boxes = [
            ...figure.querySelectorAll('[data-part=readout]'),
            ...figure.querySelectorAll('[data-part=cross] > span, [data-part=cross] > b > bdi'),
          ].filter((box) => box.checkVisibility());
          if (!boxes.length) found.push(`${name}: no values`);
          const row = figure.querySelector<HTMLInputElement>('[data-part=keys]')!.value;
          const points = [
            ...figure.querySelectorAll('[data-part=cursor] > [data-part=dot]'),
            ...figure.querySelectorAll(`[data-part=marks] [data-part=bar][data-row='${row}']`),
            ...figure.querySelectorAll(`[data-part=units][data-row='${row}'] > b`),
          ].map((point) => point.getBoundingClientRect());
          const { textContent } = figure.querySelector('[data-part=readout]')!;
          if (!points.length && !textContent!.includes('–')) found.push(`${name}: no point`);
          for (const element of boxes) {
            const box = element.getBoundingClientRect();
            if (!inside(box, outer)) found.push(`${name}: the values leave the chart`);
            if (width < 480 && box.bottom > plot.top + EDGE) {
              found.push(`${name}: the values lie on the plot`);
            }
            if (width >= 480 && box.width > plot.width * 0.45 + EDGE) {
              found.push(`${name}: the values are ${box.width} px of ${plot.width} px wide`);
            }
            if (points.some((point) => point.width && point.height && overlap(box, point))) {
              found.push(`${name}: the values cover their point`);
            }
            for (const row of element.querySelectorAll('dl > div')) {
              const swatch = row.querySelector('dt > [data-part=swatch]')?.getBoundingClientRect();
              for (const number of row.querySelectorAll('dd > *')) {
                const text = textBox(number);
                if (!text.width) continue;
                if (!inside(text, box)) {
                  found.push(`${name}: "${number.textContent}" leaves the card`);
                }
                if (swatch?.width && overlap(text, swatch)) {
                  found.push(`${name}: "${number.textContent}" lies on the mark of the name`);
                }
              }
            }
          }
        }
      }
    }
    return found;
  }, { widths: WIDTHS, readings: READINGS });
}

for (const settings of SETTINGS) {
  for (const name of ['time', 'spread', 'long names', 'hard', 'unusual']) {
    for (const dir of ['ltr', 'rtl'] as const) {
      test(`the values keep their place: "${settings}", "${name}", ${dir}`, async ({ page }) => {
        await openCharts(page, { page: name, settings, dir });
        expect(await misplaced(page)).toEqual([]);
      });
    }
  }
}

test('a very long number and its change are complete, one below the other', async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 900 });
  await openCharts(page, { page: 'unusual' });
  const figure = chart(page, 'Huge');
  const readout = figure.locator('[data-part=readout]');
  await pointAt(page, figure, 0.02);
  await page.mouse.down();
  await page.mouse.up();
  await pointAt(page, figure, 0.5);
  await expect(readout.locator('dd')).toHaveText('1,000,000,000,000+99,999,999,999,900%');
  const places = await readout.locator('dd > *').evaluateAll((texts) =>
    texts.map((text) => {
      const { top, bottom, right } = text.getBoundingClientRect();
      const card = text.closest('[data-part=readout]')!.getBoundingClientRect();
      return { top, bottom, room: card.right - right };
    })
  );
  expect(places[1].top).toBeGreaterThanOrEqual(places[0].bottom - 1);
  for (const { room } of places) expect(room).toBeGreaterThan(0);
});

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
  expect(await figure.locator('thead th').nth(1).evaluate(cut)).toBe(false);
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
