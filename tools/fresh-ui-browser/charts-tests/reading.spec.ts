import { expect, test } from '@playwright/test';
import { chart, dated, openCharts, plotBox, pointAt, SETTINGS } from './support.ts';

test('a pointer reads, pins and compares', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, line');
  const readout = figure.locator('[data-part=readout]');
  await expect(figure).toHaveAttribute('data-state', 'idle');
  await pointAt(page, figure, 0.4);
  await expect(figure).toHaveAttribute('data-state', 'inspecting');
  await expect(readout.locator('strong')).toHaveText(dated('^Wed 13 May$'));
  await page.mouse.down();
  await page.mouse.up();
  await expect(figure).toHaveAttribute('data-state', 'pinned');
  await pointAt(page, figure, 0.8);
  await expect(figure).toHaveAttribute('data-state', 'comparing');
  await expect(readout).toContainText(dated('Change since Wed 13 May'));
  await expect(figure.locator('[data-part=pin] [data-part=dot]').first()).toBeVisible();
  // The pointer leaves, and the pinned value stays.
  await page.mouse.move(2, 2);
  await expect(figure).toHaveAttribute('data-state', 'pinned');
  await page.mouse.click(2, 2);
  await expect(figure).toHaveAttribute('data-state', 'idle');
});

for (const settings of SETTINGS) {
  test(`the value stays on the screen and beside the cursor with "${settings}"`, async ({ page }) => {
    for (const width of [360, 728]) {
      await page.setViewportSize({ width, height: 900 });
      await openCharts(page, { page: 'theme', settings });
      const figure = chart(page, 'Invitations');
      for (const part of [0.02, 0.3, 0.49, 0.52, 0.75, 0.99]) {
        await pointAt(page, figure, part);
        await expect(figure).toHaveAttribute('data-state', 'inspecting');
        const read = () =>
          figure.evaluate((root) => {
            const readout = root.querySelector('[data-part=readout]')!.getBoundingClientRect();
            const cursor = root.querySelector('[data-part=cursor]')!.getBoundingClientRect();
            const inside = readout.left >= 0 && readout.right <= innerWidth;
            const beside = readout.left >= cursor.left - 2 || readout.right <= cursor.left + 2;
            return readout.width === 0 || inside && beside;
          });
        await expect.poll(read, { message: `${width} px, at ${part}` }).toBe(true);
      }
    }
  });
}

test('the keys read, pin, compare and release', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, bars');
  const slider = figure.getByRole('slider', { name: 'Invitations, bars, values' });
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(figure).toHaveAttribute('data-state', 'inspecting');
  await expect(slider).toHaveAttribute('aria-valuetext', dated('^Sat 30 May.*Sent'));
  await page.keyboard.press('Enter');
  await expect(figure).toHaveAttribute('data-state', 'pinned');
  await page.keyboard.press('Home');
  await expect(figure).toHaveAttribute('data-state', 'comparing');
  await expect(slider).toHaveAttribute('aria-valuetext', dated('^Fri 1 May.*since Sat 30 May'));
  await page.keyboard.press('Escape');
  await expect(figure).toHaveAttribute('data-state', 'idle');
});

test('a bar under the pointer is strong and the other ones are quiet', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, bars');
  await pointAt(page, figure, 0.4);
  await expect(figure.locator('[data-part=bar][data-on]')).toHaveCount(1);
  const colours = () =>
    figure.locator('[data-part=bar]').evaluateAll((bars) =>
      new Set(bars.map((bar) => getComputedStyle(bar).backgroundColor)).size
    );
  await expect.poll(colours).toBe(2);
});

test('right to left, the pointer reads the date under it', async ({ page }) => {
  await openCharts(page, { page: 'time', dir: 'rtl' });
  const figure = chart(page, 'Invitations, line');
  await pointAt(page, figure, 0.1);
  await expect(figure.locator('[data-part=readout] strong')).toHaveText(dated('^Thu 28 May$'));
});

test('linked live charts mark the same moment', async ({ page }) => {
  await openCharts(page, { page: 'linked' });
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(2);
  await pointAt(page, chart(page, 'Requests'), 0.6);
  const times = page.locator('[data-part=readout] strong');
  await expect(chart(page, 'Response time')).toHaveAttribute('data-state', 'inspecting');
  await expect(times).toHaveCount(2);
  expect(await times.first().textContent()).toBe(await times.last().textContent());
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the first tap reads, and the second one on the same value pins', async ({ page }) => {
    await openCharts(page, { page: 'time' });
    const figure = chart(page, 'Invitations, line');
    const box = await plotBox(figure);
    const tap = (part: number) =>
      page.touchscreen.tap(box.x + box.width * part, box.y + box.height / 2);
    await tap(0.6);
    await expect(figure).toHaveAttribute('data-state', 'inspecting');
    await tap(0.6);
    await expect(figure).toHaveAttribute('data-state', 'pinned');
    await tap(0.2);
    await expect(figure).toHaveAttribute('data-state', 'comparing');
    await page.touchscreen.tap(4, 4);
    await expect(figure).toHaveAttribute('data-state', 'idle');
  });

  test('every control is at least 44 px high and wide', async ({ page }) => {
    for (const name of ['time', 'marks', 'linked']) {
      await openCharts(page, { page: name });
      const small = await page.locator(
        '.ns-plot :is([data-part=key]:has(input), [data-part=pause], summary)',
      ).evaluateAll((controls) =>
        controls.map((control) => ({
          text: control.textContent,
          box: control.getBoundingClientRect(),
        })).filter(({ box }) => box.width < 44 || box.height < 44).map(({ text }) => text)
      );
      expect(small, name).toEqual([]);
    }
  });
});

test('one movement of the pointer changes only the marks of two rows', async ({ page }) => {
  await openCharts(page, { page: 'long' });
  const figure = chart(page, 'Long');
  await expect(figure.locator('tbody tr')).toHaveCount(500);
  await pointAt(page, figure, 0.5);
  await expect(figure).toHaveAttribute('data-state', 'inspecting');
  await page.evaluate(() => {
    const written = new Set<Node>();
    Object.assign(globalThis, { written });
    new MutationObserver((changes) => {
      for (const { target } of changes) written.add(target);
    }).observe(document.querySelector('.ns-plot')!, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
  });
  const date = figure.locator('[data-part=readout] strong');
  const before = await date.textContent();
  await pointAt(page, figure, 0.505);
  await expect(date).not.toHaveText(before!);
  const count = await page.evaluate(() =>
    (globalThis as unknown as { written: Set<Node> }).written.size
  );
  expect(count).toBeGreaterThan(3);
  expect(count).toBeLessThan(30);
});

test('the app can draw the value under the pointer', async ({ page }) => {
  await openCharts(page, { page: 'own' });
  const figure = chart(page, 'Own');
  await pointAt(page, figure, 0.4);
  await expect(figure.locator('[data-part=readout]')).toHaveText(/^\d+ of Acme$/);
});
