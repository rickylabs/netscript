import { expect, type Locator, type Page, test } from '@playwright/test';
import { chart, openCharts } from './support.ts';

test.use({
  // In WebKit, the pictures of Playwright need a style that the security policy of the page refuses.
  bypassCSP: true,
  contextOptions: { reducedMotion: 'reduce' },
  deviceScaleFactor: 2,
});

type Color = readonly [red: number, green: number, blue: number];

/** The colors of a column of pixels through the middle of a mark, with two for each CSS pixel. */
async function column(page: Page, x: number, top: number, height: number): Promise<Color[]> {
  const picture = await page.screenshot({ clip: { x, y: top, width: 1, height } });
  return page.evaluate(async (bytes) => {
    const data = Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0));
    const image = await createImageBitmap(new Blob([data], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, 1, image.height);
    return Array.from({ length: image.height }, (_, i) => [
      pixels[4 * i],
      pixels[4 * i + 1],
      pixels[4 * i + 2],
    ]) as [number, number, number][];
  }, picture.toString('base64'));
}

const light = (color: Color) => (color[0] + color[1] + color[2]) / 765;
/** How much light changes most between a mark and what lies on it. */
const contrast = (colors: readonly Color[]) => {
  const values = colors.map(light);
  return Math.max(...values) - Math.min(...values);
};

/** The pixels of a bar around a line that lies on it. */
async function around(page: Page, figure: Locator, bar: string, line: string): Promise<Color[]> {
  await figure.scrollIntoViewIfNeeded();
  const own = (await figure.locator(bar).first().boundingBox())!;
  const mark = (await figure.locator(line).first().boundingBox())!;
  const middle = mark.y + mark.height / 2;
  expect(middle - 6, 'the line lies inside the bar').toBeGreaterThan(own.y);
  return column(page, own.x + own.width / 2, middle - 6, 12);
}

for (const forced of [false, true]) {
  for (const theme of ['light', 'dark'] as const) {
    const name = forced ? `forced colours, ${theme}` : `the ${theme} theme`;
    test(`a line is visible on a bar of its colour in ${name}`, async ({ page }) => {
      const colorScheme = theme;
      await page.emulateMedia({ forcedColors: forced ? 'active' : 'none', colorScheme });
      await openCharts(page, { page: 'hard', theme });
      const goal = '[data-part=rule][data-way=y]';
      const bar = '[data-part=marks] [data-part=bar][data-top]';
      for (
        const [title, line] of [['Two, bars', goal], ['Two, bars', '[data-part=was]']] as const
      ) {
        const colors = await around(page, chart(page, title), bar, line);
        expect(contrast(colors), `${title}, ${line}`).toBeGreaterThan(0.5);
      }
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`on paper, the marks and the key keep their colours in the ${theme} theme`, async ({ page }) => {
    await openCharts(page, { page: 'time', theme });
    await page.emulateMedia({ media: 'print' });
    const found = await page.evaluate(() => {
      const found: string[] = [];
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const lightness = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue, opaque] = context.getImageData(0, 0, 1, 1).data;
        return opaque < 255 ? 1 : (red + green + blue) / 765;
      };
      for (const root of document.querySelectorAll('.ns-plot')) {
        const name = root.querySelector('[data-part=title]')!.textContent;
        const marks = root.querySelectorAll(
          '[data-part=bar], [data-part=dot], [data-part=swatch], [data-part=track], [data-part=was]',
        );
        for (const mark of marks) {
          const style = getComputedStyle(mark);
          const part = (mark as HTMLElement).dataset.part;
          if (style.getPropertyValue('print-color-adjust') !== 'exact') {
            found.push(`${name}: ${part} is not printed`);
          }
          const filled = part !== 'track' && style.backgroundColor !== 'rgba(0, 0, 0, 0)';
          // Paper is white.
          if (filled && lightness(style.backgroundColor) > 0.75) {
            found.push(`${name}: ${part} is ${style.backgroundColor}`);
          }
        }
        if (lightness(getComputedStyle(root).color) > 0.4) found.push(`${name}: light text`);
      }
      return [...new Set(found)];
    });
    expect(found).toEqual([]);
  });
}

test('a page printed at once shows the end of the entrance', async ({ page }) => {
  await page.emulateMedia({ media: 'print', reducedMotion: 'no-preference' });
  await openCharts(page, { page: 'time' });
  const times = await page.locator('[data-part=bar], [data-part=series]').evaluateAll((marks) =>
    marks.map((mark) => getComputedStyle(mark))
      .filter((style) => style.animationName !== 'none')
      .map((style) => `${style.animationDuration} after ${style.animationDelay}`)
  );
  expect(times.length).toBeGreaterThan(0);
  expect([...new Set(times)]).toEqual(['0s after 0s']);
});

test('a value between two gaps is a whole dot of 6 px, also at the edge of the plot', async ({ page }) => {
  await openCharts(page, { page: 'unusual' });
  for (const title of ['Gaps, line', 'Gaps, area']) {
    const figure = chart(page, title);
    await figure.scrollIntoViewIfNeeded();
    // The values are 20, 30 and 10, so the first one lies halfway up. The middle one is marked.
    const { left, right, top, bottom } = await figure.locator('path[data-alone][data-path=sent]')
      .evaluate((path) => {
        const { left, right, top, bottom } = path.getBoundingClientRect();
        return { left, right, top, bottom };
      });
    const dots = [[left, (top + bottom) / 2], [right, bottom]];
    for (const [x, y] of dots) {
      const heights: number[] = [];
      for (const side of [-2, -0.5, 1]) {
        const colors = await column(page, x + side, y - 7, 11);
        heights.push(colors.filter((color) => light(color) < light(colors[0]) - 0.4).length / 2);
      }
      const name = `${title}, ${Math.round(x)}: ${heights.join(', ')} px`;
      expect(Math.abs(heights[1] - 6), name).toBeLessThanOrEqual(1);
      // The dot has both of its sides.
      for (const side of [heights[0], heights[2]]) expect(side, name).toBeGreaterThanOrEqual(3.5);
    }
  }
});
