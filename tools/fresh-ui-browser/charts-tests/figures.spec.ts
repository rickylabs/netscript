import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { chart, openCharts, SETTINGS } from './support.ts';
import { crowdedTexts } from './texts.ts';

/** The pages in `figures.tsx` and `more-figures.tsx` of `packages/charts/tests/browser`. */
const PAGES = [
  'hours',
  'cohort',
  'days',
  'compare',
  'rows',
  'plots',
  'long rows',
  'hard rows',
  'zero rows',
  'many rows',
  'row states',
  'no rows',
  'trend',
  'share',
  'goal',
  'ranking',
  'funnel',
  'scatter',
  'long figures',
  'hard figures',
  'zero figures',
  'many figures',
  'figure states',
  'no figures',
];
/** From a small phone to a wide desktop. */
const WIDTHS = [
  290,
  320,
  358,
  390,
  414,
  480,
  520,
  560,
  640,
  728,
  790,
  840,
  1000,
  1240,
];

test.describe('without movement', () => {
  test.use({
    contextOptions: { reducedMotion: 'reduce' },
    viewport: { width: 1280, height: 900 },
  });

  for (const name of PAGES) {
    test(`the first render and the texts are right on the page "${name}"`, async ({ page }) => {
      await openCharts(page, { page: name });
      await expect(page.locator('html')).toHaveAttribute('data-different', '');
      expect(await crowdedTexts(page, WIDTHS)).toEqual([]);
    });
  }

  test('the settings of every theme choose the forms and leave room for the texts', async ({ page }) => {
    for (const settings of SETTINGS) {
      await openCharts(page, { page: 'figures', settings });
      await expect(page.locator('html'), settings).toHaveAttribute(
        'data-different',
        '',
      );
      expect(await crowdedTexts(page, WIDTHS), settings).toEqual([]);
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const name of ['figures', ...PAGES]) {
      test(`axe finds nothing on the page "${name}" in the ${theme} theme`, async ({ page }) => {
        for (const settings of name === 'figures' ? SETTINGS : ['plain']) {
          await openCharts(page, { page: name, theme, settings });
          const { violations } = await new AxeBuilder({ page }).include('main')
            .analyze();
          const found = violations.map(({ id, nodes }) =>
            `${id}: ${nodes.map((node) => node.html)}`
          );
          expect(found, settings).toEqual([]);
        }
      });
    }
  }

  for (const name of ['ranking', 'compare']) {
    test(`the ${name} legend matches the tick that stays visible behind a point`, async ({ page }) => {
      await openCharts(page, { page: name });
      const chart = page.locator(`[data-chart="${name}"][data-form="range"]`).first();
      const key = chart.locator('[data-kind="line"] > [data-part="swatch"]');
      const lane = chart.locator('[data-part="lane"]:has([data-part="was"]):has([data-part="dot"])')
        .first();
      const size = await key.evaluate((node) => node.getBoundingClientRect().toJSON());
      expect(size.width).toBeGreaterThan(0);
      expect(size.height).toBeGreaterThan(size.width);
      const tick = await lane.locator('[data-part="was"]').boundingBox();
      const dot = await lane.locator('[data-part="dot"]').boundingBox();
      expect(tick!.width).toBe(size.width);
      expect(tick!.height).toBeGreaterThan(dot!.height + 4);
    });
  }

  test('the parts of a half ring keep the shape of a circle', async ({ page }) => {
    await openCharts(page, { page: 'share' });
    for (const width of [290, 390, 1240]) {
      await page.setViewportSize({ width, height: 900 });
      const parts = await page.locator('[data-form="arc"] [data-shape="arc"]')
        .evaluateAll((marks) =>
          marks.map((mark) => {
            const whole = mark.closest('[data-part="whole"]')!;
            return {
              width: (mark as HTMLElement).offsetWidth,
              height: (mark as HTMLElement).offsetHeight,
              room: whole.clientHeight,
            };
          })
        );
      expect(parts.length).toBeGreaterThan(2);
      for (const part of parts) {
        expect(part.width).toBeGreaterThan(100);
        expect(part.height).toBe(part.width);
        // Only the upper half of the circle shows, and the box is as high as that half.
        expect(part.room).toBeLessThan(part.height / 2 + 8);
      }
    }
  });

  test('the texts in a ring never touch the ring', async ({ page }) => {
    for (const name of ['share', 'goal', 'long figures']) {
      await openCharts(page, { page: name });
      // A theme can have much larger figures, and a reader a larger text.
      for (const [figure, text] of [['', ''], ['3rem', ''], ['3rem', '200%']]) {
        await page.evaluate(([size, root]) => {
          document.documentElement.style.setProperty('--ns-chart-figure', size);
          document.documentElement.style.fontSize = root;
        }, [figure, text]);
        for (const width of [290, 390, 1240]) {
          await page.setViewportSize({ width, height: 900 });
          const texts = await page.locator('[data-part="centre"] > *').evaluateAll((parts) =>
            parts.map((part) => {
              const range = document.createRange();
              range.selectNodeContents(part);
              const ring = part.parentElement!.parentElement!.querySelector('[data-shape="arc"]')!;
              const box = ring.getBoundingClientRect();
              const ruler = ring.parentElement!.appendChild(document.createElement('i'));
              ruler.style.cssText = 'position: absolute; inline-size: var(--w)';
              const thick = ruler.getBoundingClientRect().width;
              ruler.remove();
              const radius = box.width / 2;
              const [x, y] = [box.left + radius, box.top + radius];
              const size = parseFloat(getComputedStyle(part).fontSize);
              const shown = part.getBoundingClientRect();
              // The lines after the last one that shows are cut off.
              const lines = [...range.getClientRects()].filter(({ top }) => top < shown.bottom - 2);
              // Letters are not as high as their line, so the corners of a line are empty.
              const corners = lines.flatMap((line) => {
                const middle = (line.top + line.bottom) / 2;
                return [middle - size * 0.36, middle + size * 0.36].flatMap((edge) =>
                  [line.left, line.right].map((side) => Math.hypot(side - x, edge - y))
                );
              });
              return { words: part.textContent, size, free: radius - thick - Math.max(...corners) };
            })
          );
          expect(texts.length, name).toBeGreaterThan(0);
          for (const { words, size, free } of texts) {
            const what = `"${words}" in ${name} at ${width}, ${figure || 'standard'} ${text}`;
            expect.soft(free, what).toBeGreaterThan(0);
            expect.soft(size, what).toBeGreaterThan(9);
          }
        }
      }
    }
  });

  test('no title is bolder than the strong text of the theme', async ({ page }) => {
    const weightsWith = async (property: string, value: string) => {
      await page.evaluate(
        ([name, weight]) => document.documentElement.style.setProperty(name, weight),
        [property, value],
      );
      return await page.locator('.ns-plot, .ns-plot *').evaluateAll((parts) =>
        parts.map((part) => Number(getComputedStyle(part).fontWeight))
      );
    };
    for (const name of ['theme', 'figures', 'plots']) {
      await openCharts(page, { page: name });
      const theme = await weightsWith('--ns-weight-strong', '480');
      expect(theme, name).toContain(480);
      expect(theme.filter((weight) => weight > 500), name).toEqual([]);
      // The charts can have a weight of their own.
      const own = await weightsWith('--ns-chart-strong', '520');
      expect(own, name).toContain(520);
      expect(own, name).not.toContain(480);
    }
  });

  test('no percentage covers the bars of the steps', async ({ page }) => {
    await openCharts(page, { page: 'funnel' });
    for (const width of [320, 390, 1240]) {
      await page.setViewportSize({ width, height: 900 });
      const steps = await page.locator('[data-form="lost"] li:has(em)')
        .evaluateAll((items) =>
          items.map((item) => {
            const cell = item.querySelector('[data-part="cell"]')!
              .getBoundingClientRect();
            const stay = item.querySelector('[data-part="stay"]')!
              .getBoundingClientRect();
            const text = item.querySelector('em')!;
            return {
              free: text.getBoundingClientRect().left >= cell.right,
              error: Math.abs(
                stay.width / cell.width * 100 - parseFloat(text.textContent!),
              ),
            };
          })
        );
      expect(steps).toHaveLength(4);
      for (const { free, error } of steps) {
        expect(free).toBe(true);
        expect(error).toBeLessThan(1);
      }
    }
  });

  test('the lines behind the points stay thin and quiet with every grid', async ({ page }) => {
    for (const settings of ['plain', 'squares', 'hatch']) {
      await openCharts(page, { page: 'figures', settings });
      for (const [part, side] of [['rule-x', 'inline'], ['rule-y', 'block']]) {
        const line = await page.locator(`[data-part="${part}"]`).first()
          .evaluate((rule, side) => {
            const style = getComputedStyle(rule);
            return {
              width: style.getPropertyValue(`border-${side}-start-width`),
              color: style.getPropertyValue(`border-${side}-start-color`),
              ink: style.color,
            };
          }, side);
        expect(line.width, settings).toBe('1px');
        expect(line.color, settings).not.toBe(line.ink);
      }
    }
  });

  test('a chart keeps its height in every state', async ({ page }) => {
    for (
      const [name, width] of [
        ['figure states', 390],
        ['figure states', 1240],
        ['row states', 390],
        ['row states', 1240],
      ] as const
    ) {
      await page.setViewportSize({ width, height: 900 });
      await openCharts(page, { page: name });
      const heights = await page.locator('figure.ns-plot').evaluateAll(
        (figures) => {
          const found: Record<string, number[]> = {};
          for (const figure of figures as HTMLElement[]) {
            (found[figure.dataset.chart!] ??= []).push(
              figure.getBoundingClientRect().height,
            );
          }
          return found;
        },
      );
      expect(Object.keys(heights)).toHaveLength(name === 'row states' ? 9 : 5);
      for (const [question, list] of Object.entries(heights)) {
        expect(list).toHaveLength(5);
        expect(Math.max(...list) - Math.min(...list), `${question}: ${list}`)
          .toBeLessThan(1);
      }
    }
  });

  test('nothing moves', async ({ page }) => {
    await openCharts(page, { page: 'ranking' });
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expect(page.locator('[data-part=replay]')).toBeHidden();
  });
});

test('the bars grow once, and the button lets them grow again', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openCharts(page, { page: 'ranking' });
  const growing = () =>
    chart(page, 'Paid amounts').evaluate((root) =>
      root.getAnimations({ subtree: true })
        .filter((animation) => (animation as CSSAnimation).animationName === 'ns-plot-grow').length
    );
  await expect.poll(growing).toBe(0);
  await page.getByRole('button', { name: 'Replay' }).click();
  expect(await growing()).toBeGreaterThan(0);
});

test('a pointer reads the closest point, and leaves nothing behind', async ({ page }) => {
  await openCharts(page, { page: 'scatter' });
  const figure = chart(page, 'Linear');
  const field = figure.locator('[data-part=field]');
  await field.scrollIntoViewIfNeeded();
  const point = await figure.locator('[data-part=point]').last().boundingBox();
  await page.mouse.move(point!.x + 12, point!.y + 12);
  const readout = figure.locator('[data-part=readout]');
  await expect(readout).toContainText('Full text index');
  await expect(readout).toContainText('480');
  await expect(readout).toContainText('430');
  // The values stay inside the plot, and beside their point.
  const [box, outer] = [await readout.boundingBox(), await field.boundingBox()];
  expect(box!.x).toBeGreaterThanOrEqual(outer!.x);
  expect(box!.x + box!.width).toBeLessThanOrEqual(point!.x);
  expect(box!.y).toBeGreaterThanOrEqual(outer!.y - 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(
    outer!.y + outer!.height + 1,
  );
  await page.mouse.move(2, 2);
  await expect(readout).toHaveCount(0);
});

test('the keys read every point from the start to the end', async ({ page }) => {
  await openCharts(page, { page: 'scatter' });
  const figure = chart(page, 'Logarithmic');
  const slider = figure.locator('[data-part=keys]');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute(
    'aria-valuetext',
    'Empty page, Time in ms: 4, Memory in MB: 18',
  );
  await page.keyboard.press('ArrowRight');
  await expect(figure.locator('[data-part=readout]')).toContainText('List');
  await page.keyboard.press('End');
  await expect(figure.locator('[data-part=readout]')).toContainText(
    'Full text index',
  );
  await page.keyboard.press('Tab');
  await expect(figure.locator('[data-part=readout] a[data-part=name]'))
    .toBeFocused();
  await expect(figure.locator('[data-part=readout] a[data-part=name]'))
    .toHaveAttribute('href', '/benchmarks/Full text index');
  await page.keyboard.press('Escape');
  await expect(figure.locator('[data-part=readout]')).toHaveCount(0);
  // Points past row 500 also expose an accessible link when selected with the keyboard.
  const manyFigure = chart(page, 'Many');
  const manySlider = manyFigure.locator('[data-part=keys]');
  await manySlider.focus();
  const reached = await manySlider.evaluate(async (input: HTMLInputElement) => {
    const target = Number(input.max);
    for (let i = 0; i <= target; i++) {
      input.value = String(i);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((done) => queueMicrotask(() => done(undefined)));
      if (input.getAttribute('aria-valuetext')?.startsWith('Case 501,')) {
        return true;
      }
    }
    return false;
  });
  expect(reached).toBe(true);
  await expect(manyFigure.locator('[data-part=readout]')).toContainText(
    'Case 501',
  );
  await page.keyboard.press('Tab');
  const link = manyFigure.locator('[data-part=readout] a[data-part=name]');
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute('href', '/benchmarks/Case 501');
  // Tabbing out of the field closes the readout cleanly.
  await page.keyboard.press('Tab');
  await expect(manyFigure.locator('[data-part=readout]')).toHaveCount(0);
});

test('the values of a point stay in a narrow plot', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await openCharts(page, { page: 'scatter' });
  const figure = chart(page, 'Logarithmic');
  const slider = figure.locator('[data-part=keys]');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 10; i++) {
    const inside = await figure.evaluate((root) => {
      const [box, field] = ['readout', 'field'].map((part) =>
        root.querySelector(`[data-part=${part}]`)!.getBoundingClientRect()
      );
      return box.left >= field.left && box.right <= field.right + 1 &&
        box.top >= field.top - 1 &&
        box.bottom <= field.bottom + 1;
    });
    expect(inside, `${i}`).toBe(true);
    await page.keyboard.press('ArrowRight');
  }
});

test('a movement of the pointer does not touch the points', async ({ page }) => {
  await openCharts(page, { page: 'scatter' });
  const figure = chart(page, 'Many');
  const field = figure.locator('[data-part=field]');
  await field.scrollIntoViewIfNeeded();
  await figure.evaluate((root) => {
    const changes: MutationRecord[] = [];
    new MutationObserver((records) => changes.push(...records))
      .observe(root.querySelector('[data-part=points]')!, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    Object.assign(globalThis, { changes });
  });
  const box = await field.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2, {
    steps: 8,
  });
  await expect(figure.locator('[data-part=readout]')).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(globalThis, 'changes').length))
    .toBe(0);
});

test('pointing at a row quiets the other parts', async ({ page }) => {
  await openCharts(page, { page: 'share' });
  const figure = chart(page, 'Members by source, bar');
  await figure.locator('[data-part=items] > li').nth(1).hover();
  await expect(figure.locator('[data-part=part]').nth(0)).toHaveCSS(
    'opacity',
    '0.35',
  );
  await expect(figure.locator('[data-part=part]').nth(1)).toHaveCSS(
    'opacity',
    '1',
  );
});

test('forced colours keep the marks apart from the page', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  for (
    const name of [
      'share',
      'goal',
      'ranking',
      'funnel',
      'scatter',
      'trend',
      'hours',
      'cohort',
      'days',
      'compare',
      'rows',
      'plots',
    ]
  ) {
    await openCharts(page, { page: name });
    const lost = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.cssText = 'background: Canvas; forced-color-adjust: none';
      const canvas = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const marks = '[data-fill]:not([data-part=track]), [data-shape]:not([data-part=track]), ' +
        '[data-part=point], [data-part=items] [data-part=swatch]';
      return [...document.querySelectorAll(marks)].filter((mark) => {
        const { backgroundColor, backgroundImage } = getComputedStyle(mark);
        // The best day of a strip has the other way round: a light mark on a dark field.
        return mark.checkVisibility() &&
          !mark.closest('[data-form=strip] [data-peak]') &&
          backgroundColor === canvas && backgroundImage === 'none';
      }).length;
    });
    expect(lost, name).toBe(0);
  }
});

test('the numbers on the colours of a scale are easy to read', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    for (const forcedColors of ['none', 'active'] as const) {
      await page.emulateMedia({
        forcedColors,
        colorScheme: theme,
        reducedMotion: 'reduce',
      });
      for (const name of ['days', 'hours', 'cohort']) {
        await openCharts(page, { page: name, theme });
        const result = await page.evaluate(() => {
          const canvas = document.createElement('canvas').getContext('2d', {
            willReadFrequently: true,
          })!;
          // The canvas turns every way to write a colour into red, green and blue.
          const light = (color: string) => {
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].slice(
              0,
              3,
            )
              .map((part) => part / 255)
              .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const cells = [...document.querySelectorAll('[data-tint]:not(path)')];
          const ratios = cells.map((cell) => {
            const { color, backgroundColor } = getComputedStyle(cell);
            const [high, low] = [light(color), light(backgroundColor)].sort((
              a,
              b,
            ) => b - a);
            return (high + 0.05) / (low + 0.05);
          });
          return { cells: cells.length, least: Math.min(...ratios) };
        });
        expect(result.cells, name).toBeGreaterThan(20);
        expect(result.least, `${name}, ${theme}, ${forcedColors}`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

test('the keyboard reaches what scrolls and the links of the days', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openCharts(page, { page: 'hours' });
  const region = page.getByRole('region', { name: 'By hour, sheet' });
  await region.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => region.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await region.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  const endVisible = await region.evaluate((element) => {
    const outer = element.getBoundingClientRect();
    const headers = [...element.querySelectorAll('thead th')];
    const hour23 = headers.find((cell) => cell.textContent?.trim() === '23')
      ?.getBoundingClientRect();
    const total = headers.find((cell) => cell.textContent?.trim() === 'Total')
      ?.getBoundingClientRect();
    return Boolean(
      hour23 && total &&
        hour23.left >= outer.left - 1 && hour23.right <= outer.right + 1 &&
        total.left >= outer.left - 1 && total.right <= outer.right + 1,
    );
  });
  expect(endVisible).toBe(true);
  await openCharts(page, { page: 'days' });
  const day = chart(page, 'By day, month').locator('a').first();
  await expect(day).toHaveAccessibleName(/^Monday,? 1 June 2026$/);
  await expect(day).toHaveAttribute('href', '/reports/2026-06-01');
});

test('narrow slope chart keeps long row names readable without clipping', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openCharts(page, { page: 'compare' });
  const figure = chart(page, 'Moments, slope');
  const fit = await figure.evaluate((root) => {
    const label = [...root.querySelectorAll<HTMLElement>('[data-part=name]')]
      .find((node) => node.textContent?.trim() === 'Finance and administration');
    return {
      found: Boolean(label),
      labelFits: Boolean(label && label.scrollWidth <= label.clientWidth + 1),
      figureFits: root.scrollWidth <= root.clientWidth + 1,
    };
  });
  expect(fit).toEqual({ found: true, labelFits: true, figureFits: true });
});

test('a flow keeps its words whole on a small phone and never scrolls', async ({ page }) => {
  await openCharts(page, { page: 'plots' });
  const flow = chart(page, 'Long words');
  // Letters of equal width need the most room.
  await flow.evaluate((figure) => (figure as HTMLElement).style.fontFamily = 'monospace');
  for (const width of [290, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(flow).toBeVisible();
    const { broken, over } = await flow.evaluate((figure) => {
      const broken = [...figure.querySelectorAll('[data-part=node] bdi')].flatMap((name) => {
        const text = name.firstChild as Text;
        return [...text.data.matchAll(/\S+/g)].filter(({ 0: word, index }) => {
          const range = document.createRange();
          range.setStart(text, index);
          range.setEnd(text, index + word.length);
          return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1;
        }).map(([word]) => word);
      });
      const scroll = figure.querySelector('[data-part=scroll]')!;
      return { broken, over: scroll.scrollWidth - scroll.clientWidth };
    });
    expect({ width, broken, over }).toEqual({ width, broken: [], over: 0 });
  }
});

test('a tile of a map shows a text whole or not at all', async ({ page }) => {
  let narrow = false;
  for (const [name, title] of [['many figures', 'Twelve'], ['share', 'Members by source']]) {
    await openCharts(page, { page: name });
    const map = chart(page, `${title}, map`);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(map).toBeVisible();
      const tiles = await map.evaluate((figure) =>
        [...figure.querySelectorAll('[data-part=part]')].map((tile) => {
          const height = (text: Element | null) => text ? text.getBoundingClientRect().height : 0;
          const wide = tile.getBoundingClientRect().width;
          const [label, part] = [
            tile.querySelector(':scope > b'),
            tile.querySelector(':scope > em'),
          ];
          return { tile: height(tile), wide, name: height(label), number: height(part) };
        })
      );
      // A line of a tile is 20 px high, and a tall tile has two lines for its name. A number needs
      // 56 px of height and 40 px of width.
      for (const { tile, wide, name, number } of tiles) {
        expect({ width, tile, wide, name, number }).toEqual({
          width,
          tile,
          wide,
          name: tile < 28 ? 0 : tile < 80 ? 20 : 40,
          number: tile < 56 || wide < 40 ? 0 : 20,
        });
      }
      expect(tiles.some(({ number }) => number === 20)).toBe(true);
      narrow ||= tiles.some(({ tile, wide }) => tile >= 56 && wide < 40);
    }
  }
  // The pages have a tile that is high enough for its number and too narrow for it.
  expect(narrow).toBe(true);
});

test('toggling timeZone on Days keeps hook order stable across renders', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openCharts(page, { page: 'switch zone' });
  const figure = chart(page, 'Zone switch');
  const toggle = page.getByRole('button', { name: 'Toggle time zone' });
  await expect(figure.locator('[data-part=days]')).toContainText('2 June 2026');
  await toggle.click();
  await expect(figure.locator('[data-part=days]')).toContainText('1 June 2026');
  await toggle.click();
  await expect(figure.locator('[data-part=days]')).toContainText('2 June 2026');
  expect(errors).toEqual([]);
});

test.describe('without a script', () => {
  test.use({ javaScriptEnabled: false });

  test('every chart has its values, its links and its table', async ({ page }) => {
    await openCharts(page, { page: 'figures' }, false);
    await expect(page.locator('.ns-plot input, .ns-plot button')).toHaveCount(
      0,
    );
    await expect(chart(page, 'Members by source').locator('a')).toHaveCount(5);
    await expect(chart(page, 'Members by source').locator('a').first())
      .toHaveAttribute('href', '/sources/Invitation');
    await expect(page.getByRole('meter')).toHaveAttribute(
      'aria-valuenow',
      '86',
    );
    const scatter = chart(page, 'Time and memory');
    await expect(scatter.locator('[data-part=point]')).toHaveCount(10);
    await scatter.locator('summary').click();
    await expect(scatter.locator('tbody tr')).toHaveCount(10);
    await expect(chart(page, 'Sign-ins by day').locator('a')).toHaveCount(28);
    const hours = chart(page, 'Sign-ins by hour');
    await hours.locator('summary').click();
    await expect(hours.locator('[data-part=data] tbody tr')).toHaveCount(8);
    await expect(chart(page, 'What happens to invitations').locator('ul > li'))
      .toHaveCount(5);
    await openCharts(page, { page: 'scatter' }, false);
    const manyScatter = chart(page, 'Many');
    await manyScatter.locator('[data-part=data] > summary').click();
    await manyScatter.locator('[data-part=more] > summary').click();
    await expect(manyScatter.locator('a[href="/benchmarks/Case 501"]'))
      .toBeVisible();
  });
});

test('data that a chart cannot draw gives a warning in development', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });
  await openCharts(page, { page: 'hard figures', development: '' });
  await expect.poll(() => warnings.join('\n')).toContain(
    '"Below zero, ring": Values below zero in value: 1.',
  );
  const all = warnings.join('\n');
  expect(all).toContain(
    '"Two with one name, units": Values below zero in value: 1.',
  );
  expect(all).not.toContain('"Two with one name, bars"');
  await openCharts(page, { page: 'hard rows', development: '' });
  await expect.poll(() => warnings.join('\n')).toContain(
    '"A circle": Links that lead back',
  );
  const rows = warnings.join('\n');
  for (
    const text of [
      '"By hour, dots": Values below zero in value: 1.',
      '"By day, month": Rows with the same day in Europe/Zurich: 2.',
      '"Moments, waterfall": Rows without one of their two values: 2.',
      '"Parts, stack": Values below zero in parts: 1.',
      '"Gaps": Values below 0 or above 1: 2.',
      '"Few values": Values that are not numbers: 1.',
    ]
  ) {
    expect(rows).toContain(text);
  }
  await openCharts(page, { page: 'scatter', development: '' });
  await expect.poll(() => warnings.join('\n')).toContain(
    '"Without a place": Values that are not',
  );
});
