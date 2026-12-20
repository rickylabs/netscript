import { expect, type Locator, test } from '@playwright/test';
import { chart, dated, openCharts } from './support.ts';

/** The labels of the value axis, without the ones that fade out. */
const axis = (figure: Locator): Promise<string[]> =>
  figure.locator('[data-part=axis-y] > span:not([data-leaving])').allTextContents();

test('a legend hides a series, and the axis and the table follow', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, stack');
  const before = await axis(figure);
  await figure.getByRole('checkbox', { name: 'Members' }).uncheck();
  await expect.poll(() => axis(figure)).not.toEqual(before);
  // The last series stays, because an empty chart says nothing.
  await figure.getByRole('checkbox', { name: 'Guests' }).click();
  await expect(figure.getByRole('checkbox', { name: 'Guests' })).toBeChecked();

  await figure.getByText('Values as a table').click();
  await expect(figure.getByRole('row')).toHaveCount(32);
  await expect(figure.getByRole('columnheader', { name: 'Guests' })).toBeVisible();
});

test('a zoom that changes its direction does not jump', async ({ page }) => {
  await openCharts(page, { page: 'marks' });
  const figure = chart(page, 'Range');
  await expect(figure).toBeVisible();
  const steps = await figure.evaluate(async (root) => {
    const frame = root.querySelector<HTMLElement>('[data-part=frame]')!;
    const [week, , all] = root.querySelectorAll<HTMLElement>('[data-part=actions] button');
    const track: [time: number, start: number][] = [];
    const start = performance.now();
    all.click();
    setTimeout(() => week.click(), 130);
    await new Promise<void>((done) => {
      const read = () => {
        const time = performance.now() - start;
        track.push([time, Number(frame.style.getPropertyValue('--x0'))]);
        if (time < 1700) requestAnimationFrame(read);
        else done();
      };
      requestAnimationFrame(read);
    });
    return track;
  });
  // 85 of 92 days lie before the last week.
  expect(steps.at(-1)![1]).toBeCloseTo(85 / 92, 1);
  const jumps = steps.slice(1).map(([time, value], i) =>
    Math.abs(value - steps[i][1]) / Math.max(1, (time - steps[i][0]) / 16.7)
  );
  expect(Math.max(...jumps)).toBeLessThan(0.25);
  await expect(figure.locator('[data-move]')).toHaveCount(0);
});

test('the heading counts to the total of the new range', async ({ page }) => {
  await openCharts(page, { page: 'marks' });
  const figure = chart(page, 'Range');
  const value = figure.locator('[data-part=value]');
  await expect(value).toHaveText('1,359');
  await figure.getByRole('button', { name: '7', exact: true }).click();
  await expect(value).toHaveText('312');
  await figure.getByRole('button', { name: '31' }).click();
  await expect(value).toHaveText('1,359');
});

test('the overview moves the visible part with its handles and its window', async ({ page }) => {
  await openCharts(page, { page: 'marks' });
  const figure = chart(page, 'Composed');
  const range = () =>
    figure.locator('[data-part=frame]').evaluate((frame) =>
      ['--x0', '--x1'].map((name) => Number(frame.style.getPropertyValue(name)))
    );
  const first = figure.getByRole('slider', { name: 'First value' });
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(first).toHaveAttribute('aria-valuetext', dated('^Sun 3 May$'));
  await expect.poll(async () => (await range())[0]).toBeCloseTo(2 / 31, 1);

  const overview = figure.locator('[data-part=window]');
  await overview.scrollIntoViewIfNeeded();
  const box = (await overview.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + 4, { steps: 4 });
  await page.mouse.up();
  await expect(first).toHaveAttribute('aria-valuetext', dated('^Fri 1 May$'));
  await expect(figure.getByRole('slider', { name: 'Last value' }))
    .toHaveAttribute('aria-valuetext', dated('^Fri 29 May$'));
});

test('the values between gaps move as dots', async ({ page }) => {
  await openCharts(page, { page: 'unusual' });
  const figure = chart(page, 'Gaps, doubled');
  await figure.scrollIntoViewIfNeeded();
  const paths = await figure.evaluate(async (root) => {
    const dots = root.querySelector('path[data-alone]')!;
    const found = [dots.getAttribute('d')!];
    root.querySelector<HTMLElement>('[data-part=actions] button')!.click();
    const start = performance.now();
    while (performance.now() - start < 1200) {
      await new Promise(requestAnimationFrame);
      found.push(dots.getAttribute('d')!);
    }
    return found;
  });
  expect(new Set(paths).size).toBeGreaterThan(4);
  for (const path of paths) expect(path).toMatch(/^(M[-\d.]+ [-\d.]+h\.01){3}$/);
  const height = (path: string) => Number(path.split(/[ h]/)[1]);
  expect(height(paths.at(-1)!) / height(paths[0])).toBeCloseTo(2, 2);
});

test('a live chart follows the clock and stops on demand', async ({ page }) => {
  await openCharts(page, { page: 'linked' });
  const frame = chart(page, 'Requests').locator('[data-part=frame]');
  const start = () => frame.evaluate((element) => Number(element.style.getPropertyValue('--x0')));
  const before = await start();
  await expect.poll(start).not.toBe(before);
  await chart(page, 'Requests').getByRole('button', { name: 'Pause' }).click();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  const stood = await start();
  await page.waitForTimeout(300);
  expect(await start()).toBe(stood);
  await chart(page, 'Requests').getByRole('button', { name: 'Resume' }).click();
  await page.mouse.move(2, 2);
  await expect.poll(start).not.toBe(stood);
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('a chart shows the result at once', async ({ page }) => {
    await openCharts(page, { page: 'marks' });
    const result = await chart(page, 'Range').evaluate(async (root) => {
      root.querySelector<HTMLElement>('[data-part=actions] button')!.click();
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const frame = root.querySelector<HTMLElement>('[data-part=frame]')!;
      return {
        start: Number(frame.style.getPropertyValue('--x0')),
        entrance: getComputedStyle(root.querySelector('[data-part=bar]')!).animationName,
        fade: getComputedStyle(root.querySelector('[data-part=axis-y] > span')!).transitionDuration,
      };
    });
    expect(result.start).toBeCloseTo(85 / 92, 1);
    expect(result.entrance).toBe('none');
    expect(result.fade).toBe('0s');
  });

  test('a live chart takes one step each second', async ({ page }) => {
    await openCharts(page, { page: 'linked' });
    const steps = await chart(page, 'Requests').locator('[data-part=frame]').evaluate(
      async (frame) => {
        const starts: string[] = [];
        let writes = 0;
        new MutationObserver((changes) => {
          writes += changes.length;
          starts.push(frame.style.getPropertyValue('--x0'));
        }).observe(frame, { attributeFilter: ['style'] });
        await new Promise((done) => setTimeout(done, 3200));
        return { places: new Set(starts).size, writes };
      },
    );
    expect(steps.places).toBeGreaterThanOrEqual(3);
    expect(steps.places).toBeLessThanOrEqual(4);
    // New rows write the range again.
    expect(steps.writes).toBeLessThan(20);
  });
});
