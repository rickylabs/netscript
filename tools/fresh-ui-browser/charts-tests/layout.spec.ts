import { expect, test } from '@playwright/test';
import { crowded, openCharts, SETTINGS } from './support.ts';

const WIDTHS = [290, 320, 360, 414, 480, 560, 640, 728, 840, 1000, 1240];

test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const settings of SETTINGS) {
  test(`labels have room from 290 to 1,240 px with the settings "${settings}"`, async ({ page }) => {
    const found: string[] = [];
    for (const name of ['theme', 'marks']) {
      await openCharts(page, { page: name, settings });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        found.push(...await crowded(page));
      }
    }
    expect(found).toEqual([]);
  });
}

for (const name of ['time', 'spread']) {
  test(`every form of "${name}" has room from 290 to 1,240 px`, async ({ page }) => {
    await openCharts(page, { page: name });
    const found: string[] = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      found.push(...await crowded(page));
    }
    expect(found).toEqual([]);
  });
}

test('time runs from right to left in right-to-left text', async ({ page }) => {
  const found: string[] = [];
  for (const settings of SETTINGS) {
    await openCharts(page, { page: 'theme', dir: 'rtl', settings });
    for (const width of [320, 760]) {
      await page.setViewportSize({ width, height: 900 });
      found.push(...await crowded(page));
    }
  }
  expect(found).toEqual([]);

  await openCharts(page, { page: 'time', dir: 'rtl' });
  const bars = page.locator('[data-form=bars] [data-part=bar]');
  const first = await bars.first().boundingBox();
  const last = await bars.last().boundingBox();
  expect(first!.x).toBeGreaterThan(last!.x);
  // The line turns around with the axis: its highest point stays at the date of the resting dot.
  const shift = await page.locator('[data-form=line]').evaluate((root) => {
    const path = root.querySelector<SVGPathElement>('[data-part=line] > path')!;
    let top = path.getPointAtLength(0);
    for (let at = 0; at < path.getTotalLength(); at += 2) {
      const point = path.getPointAtLength(at);
      if (point.y < top.y) top = point;
    }
    const place = new DOMPoint(top.x, top.y).matrixTransform(path.getScreenCTM()!);
    const dot = root.querySelector('[data-part=dot]')!.getBoundingClientRect();
    return Math.abs(place.x - (dot.x + dot.width / 2));
  });
  expect(shift).toBeLessThan(3);
});

test('a chart keeps its height in every state', async ({ page }) => {
  for (const settings of SETTINGS) {
    await openCharts(page, { page: 'states', settings });
    const heights = await page.locator('.ns-plot').evaluateAll((charts) =>
      charts.map((chart) => chart.getBoundingClientRect().height)
    );
    expect(new Set(heights).size, `${settings}: ${heights}`).toBe(1);
  }
});
