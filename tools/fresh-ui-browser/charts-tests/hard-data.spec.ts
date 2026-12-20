import { expect, type Locator, type Page, test } from '@playwright/test';
import { chart, openCharts, plotBox, SETTINGS } from './support.ts';

test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Move the pointer to a value of the axis of the chart "Steps", which goes from 0 to 45. */
async function pointAtStep(page: Page, figure: Locator, value: number): Promise<void> {
  const box = await plotBox(figure);
  await page.mouse.move(box.x + box.width * value / 45, box.y + box.height / 2);
}

test('the bar under the pointer is read, whatever bar has the nearest middle', async ({ page }) => {
  await openCharts(page, { page: 'hard' });
  const figure = chart(page, 'Steps');
  const readout = figure.locator('[data-part=readout]');
  for (
    const [value, text] of [
      [6.6, '0 to 8Invitations100'],
      [8.5, '8 to 9Invitations10'],
      [9.5, '9 to 45Invitations4'],
      [44, '9 to 45Invitations4'],
    ] as const
  ) {
    await pointAtStep(page, figure, value);
    await expect(readout, String(value)).toHaveText(text);
  }
  await page.mouse.move(2, 2);
  // The keys go from bar to bar.
  await figure.getByRole('slider').focus();
  await page.keyboard.press('Home');
  await expect(readout).toHaveText('0 to 8Invitations100');
  await page.keyboard.press('ArrowRight');
  await expect(readout).toHaveText('8 to 9Invitations10');
});

test('a missing value has no head, and a negative one has it at its end', async ({ page }) => {
  for (const settings of SETTINGS) {
    await openCharts(page, { page: 'hard', settings });
    /** The distance from the head of each stem to the end of the stem. */
    const distances = (title: string) =>
      chart(page, title).locator('[data-part=marks] [data-part=bar]').evaluateAll((bars) =>
        bars.map((bar) => {
          const box = bar.getBoundingClientRect();
          const head = getComputedStyle(bar, '::before');
          const [, shift] = head.translate.split(' ');
          const height = parseFloat(head.height);
          const middle = parseFloat(head.top) + height / 2 +
            parseFloat(shift) * (shift.endsWith('%') ? height / 100 : 1);
          return Math.abs(middle - ((bar as HTMLElement).dataset.fill === 'down' ? box.height : 0));
        })
      );
    const gaps = await distances('Gaps, slim');
    expect(gaps.length, settings).toBe(3);
    const mixed = await distances('Mixed, slim');
    expect(mixed.length, settings).toBe(5);
    for (const distance of [...gaps, ...mixed]) expect(distance, settings).toBeLessThan(0.6);
  }
});

test('the parts of a stack below zero start at zero', async ({ page }) => {
  await openCharts(page, { page: 'hard' });
  const gaps = await chart(page, 'Mixed, stack').evaluate((root) => {
    const zero = root.querySelector('[data-zero]')!.getBoundingClientRect();
    const [, top] = [0, zero.top + zero.height / 2];
    return [0, 1].map((row) => {
      const [first, second] = root.querySelectorAll(`[data-part=marks] [data-row='${row}']`);
      const [upper, lower] = [first, second].map((bar) => bar.getBoundingClientRect());
      return [upper.top - top, lower.top - upper.bottom];
    });
  });
  for (const [toZero, between] of gaps) {
    expect(toZero).toBeCloseTo(0, 0);
    expect(between).toBeCloseTo(2, 0);
  }
});

test('400 bars have a pixel each while there is room, and never more than their space', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const settings of SETTINGS) {
    await openCharts(page, { page: 'hard', settings });
    const found = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const found: string[] = [];
      for (const width of [290, 390, 760, 1240]) {
        main.style.width = `${width}px`;
        for (const form of ['bars', 'slim', 'pills']) {
          const root = document.querySelector(`[data-form=${form}]:has([data-row='399'])`)!;
          const plot = root.querySelector('[data-part=plot]')!.getBoundingClientRect();
          const marks = root.querySelectorAll<HTMLElement>(
            '[data-part=bar], [data-part=track], [data-part=was]',
          );
          const wrong = [...marks].flatMap((mark) => {
            const [from, to] = ['--u0', '--u1'].map((name) =>
              Number(mark.style.getPropertyValue(name))
            );
            const space = (to - from) * plot.width;
            const { width: own } = mark.getBoundingClientRect();
            // Browsers round a width to a part of a pixel.
            const fits = own < space + 0.03 && own > Math.min(1, space) - 0.03;
            return fits ? [] : [`${form} at ${width} px: ${own} px of ${space} px`];
          });
          found.push(...wrong.slice(0, 2));
        }
      }
      return found;
    });
    expect(found, settings).toEqual([]);
  }
});

test('each of 400 bars has a place of its own', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const settings of SETTINGS) {
    await openCharts(page, { page: 'hard', settings });
    const found = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const found: string[] = [];
      for (const width of [290, 390, 760, 1240]) {
        main.style.width = `${width}px`;
        for (const form of ['bars', 'slim', 'pills']) {
          const root = document.querySelector(`[data-form=${form}]:has([data-row='399'])`)!;
          const boxes = [...root.querySelectorAll('[data-part=marks] [data-part=bar]')]
            .map((bar) => bar.getBoundingClientRect());
          const touching = boxes.slice(1).filter((box, i) => box.left < boxes[i].right - 0.05);
          const places = new Set(boxes.map((box) => box.left.toFixed(2)));
          if (boxes.length !== 400 || places.size !== 400 || touching.length) {
            found.push(
              `${form} at ${width} px: ${places.size} places for ${boxes.length} bars, and ` +
                `${touching.length} of them lie on the one before`,
            );
          }
        }
      }
      return found;
    });
    expect(found, settings).toEqual([]);
  }
});

test('one answer among a hundred shows as a part of a dot', async ({ page }) => {
  for (const settings of SETTINGS) {
    for (const width of [320, 1300]) {
      await page.setViewportSize({ width, height: 900 });
      await openCharts(page, { page: 'unusual', settings });
      // One dot stands for five answers, and the steps have 100, 1, 0 and 4 of them.
      const figure = chart(page, 'Whole, dots');
      await expect(figure.locator('[data-part=footer]')).toHaveText(
        'Answers: one dot stands for 5',
      );
      const shares = await figure.locator('[data-part=units]').evaluateAll((steps) =>
        steps.map((step) => {
          const [full, rest] = [...step.children].map((part) => part.getBoundingClientRect());
          const size = full.width / 2;
          return [full.height / size, rest.width / size, rest.height / size];
        })
      );
      const [hundred, one, none, four] = shares;
      const name = `${settings}, ${width} px`;
      expect(hundred[0], name).toBeCloseTo(10, 1);
      expect(hundred[1], name).toBe(0);
      expect(one[1], name).toBeCloseTo(1 / 3, 1);
      expect(one[2], name).toBeCloseTo(1, 1);
      expect(none.slice(0, 2), name).toEqual([0, 0]);
      expect(four[1], name).toBeCloseTo(0.8, 1);
    }
  }
});

test('a name or a total of a group is complete, or it is not there', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  const visible = await (async () => {
    const counts: number[] = [];
    for (const name of ['time', 'marks']) {
      await openCharts(page, { page: name });
      const { cut, seen } = await page.evaluate(() => {
        const cut: string[] = [];
        const seen: number[] = [];
        const main = document.querySelector('main')!;
        for (const width of [180, 200, 230, 260, 290, 340, 390, 480, 900]) {
          main.style.width = `${width}px`;
          let count = 0;
          for (const group of document.querySelectorAll('[data-part=groups] > span')) {
            const outer = group.getBoundingClientRect();
            for (const line of group.querySelectorAll('b, em, small')) {
              const range = document.createRange();
              range.selectNodeContents(line);
              const text = range.getBoundingClientRect();
              const own = line.getBoundingClientRect();
              const box = {
                left: Math.max(own.left, outer.left),
                right: Math.min(own.right, outer.right),
                top: Math.max(own.top, outer.top),
                bottom: Math.min(own.bottom, outer.bottom),
              };
              const wide = Math.min(text.right, box.right) - Math.max(text.left, box.left);
              const high = Math.min(text.bottom, box.bottom) - Math.max(text.top, box.top);
              // Half a line or less of a pixel is nothing that a reader sees.
              if (wide < 1 || high < 2) continue;
              count++;
              if (wide < text.width - 0.75) cut.push(`${line.textContent} at ${width} px`);
              const lines = line as HTMLElement;
              if (lines.scrollWidth > lines.clientWidth + 1 && wide > lines.clientWidth - 1) {
                cut.push(`${line.textContent} at ${width} px ends with dots`);
              }
            }
          }
          seen.push(count);
        }
        return { cut, seen };
      });
      expect(cut, name).toEqual([]);
      counts.push(seen.at(-1)!);
    }
    return counts;
  })();
  // Wide charts show the totals and the names of the five weeks, and the names alone.
  expect(visible).toEqual([10, 5]);
});

test('a movement in an overview without a width changes nothing', async ({ page }) => {
  await openCharts(page, { page: 'time' });
  const figure = chart(page, 'Invitations, brush');
  const frame = figure.locator('[data-part=frame]');
  const view = () =>
    frame.evaluate((element: HTMLElement) =>
      ['--x0', '--x1'].map((name) => element.style.getPropertyValue(name))
    );
  const before = await view();
  const brush = figure.locator('[data-part=brush]');
  await brush.scrollIntoViewIfNeeded();
  await brush.evaluate((element: HTMLElement) => {
    element.style.inlineSize = '0';
    // The handles would lie over the window.
    for (const input of element.querySelectorAll('input')) input.style.display = 'none';
  });
  // The border of the window is all that is left.
  const box = (await brush.locator('[data-part=window]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (const by of [0, 3, 40, -40]) {
    await page.mouse.move(box.x + box.width / 2 + by, box.y + box.height / 2);
  }
  await page.mouse.up();
  expect(await view()).toEqual(before);
});

test('many bars have a warning in development', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });
  await openCharts(page, { page: 'hard', development: '' });
  await expect.poll(() => warnings.length).toBeGreaterThan(0);
  expect(warnings.filter((text) => text.includes('rows as bars')).sort()).toEqual(
    ['bars', 'pills', 'slim'].map((form) =>
      `[@netscript/charts] "Many, ${form}": The chart shows 400 rows as bars. From 150 rows on, a ` +
      'line is easier to read. Draw a line or an area, add the rows up to weeks or months, or show ' +
      'fewer rows with view.'
    ),
  );
});
