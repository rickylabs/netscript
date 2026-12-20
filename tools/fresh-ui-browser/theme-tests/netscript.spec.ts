import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';

const FAMILIES = [
  'button',
  'input',
  'select',
  'checkbox',
  'radio',
  'switch',
  'tabs',
  'menu',
  'dialog',
  'tooltip',
  'card',
] as const;

/** The families with a left and a bottom side. */
const RAISED = ['button', 'select', 'card'] as const;

const CONTROLS =
  ':is(.ns-btn, .ns-input, .ns-select, .ns-textarea, .ns-card, input, [role="tab"][data-target])';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Opens the page, forces the states of its cases and waits for fonts and layers. */
async function open(page: Page, scheme: string | null | undefined): Promise<void> {
  await page.route('http://theme.test/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ path: file('../test-results/theme.html') });
    if (pathname === '/theme.css') {
      return route.fulfill({ path: file('../test-results/theme.css') });
    }
    if (pathname.startsWith('/fonts/')) {
      return route.fulfill({ path: file(`../../../docs/site/assets${pathname}`) });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('/');
  await page.evaluate((value) => {
    document.documentElement.dataset.scheme = value;
  }, scheme ?? 'light');
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const { root } = await session.send('DOM.getDocument', { depth: -1 });
  const force = async (selector: string, state: string) => {
    const { nodeIds } = await session.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector,
    });
    expect(nodeIds.length, selector).toBeGreaterThan(0);
    for (const nodeId of nodeIds) {
      await session.send('CSS.forcePseudoState', {
        nodeId,
        forcedPseudoClasses: state.split(' '),
      });
    }
  };
  for (const state of ['hover', 'hover active', 'focus focus-visible']) {
    await force(`[data-force="${state}"] ${CONTROLS}`, state);
  }
  for (const state of ['hover', 'focus focus-visible']) {
    await force(`[data-target="${state}"]`, state);
  }
  await page.locator('html[data-ready="true"]').waitFor();
}

const family = (page: Page, id: string): Locator => page.locator(`[data-family="${id}"]`);

/** Width of the left side of every raised surface on the page, by case. */
const sides = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.ns-btn, .ns-card, .ns-field__control, .ns-button-group')].map(
        (element, index) => {
          const style = getComputedStyle(element, '::before');
          const name = element.closest('[data-case]')?.getAttribute('data-case');
          return [
            `${index} ${name} ${element.className}`,
            style.content === 'none' ? 'none' : style.width,
          ];
        },
      ),
    )
  );

test.describe('NetScript theme', () => {
  for (const id of FAMILIES) {
    test(`${id}: every state`, async ({ page, colorScheme }) => {
      await open(page, colorScheme);
      await expect(family(page, id)).toHaveScreenshot(`${id}.png`);
    });
  }

  test('axe finds nothing on the page with all families', async ({ page, colorScheme }) => {
    test.setTimeout(120_000);
    await open(page, colorScheme);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target).join(', ')}`),
    ).toEqual([]);
  });

  test('a raised surface contains no other raised surface', async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    const found = await sides(page);
    const inside = Object.entries(found).filter(([name]) =>
      name.includes('with actions') && name.includes('ns-btn')
    );
    expect(inside.length).toBe(2);
    expect(inside.map(([, width]) => width)).toEqual(['0px', '0px']);
  });

  test('nothing moves with reduced motion', async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll('[data-family] *')].flatMap((element) =>
        [undefined, '::before', '::after'].flatMap((pseudo) => {
          const style = getComputedStyle(element, pseudo);
          const lasts = (value: string) =>
            value.split(',').some((part) => parseFloat(part) > 0.001);
          const moves = /all|transform|top|left|width|height|translate|scale|rotate/;
          return (lasts(style.transitionDuration) && moves.test(style.transitionProperty)) ||
              (style.animationName !== 'none' && lasts(style.animationDuration))
            ? [`${element.className} ${pseudo ?? ''}`]
            : [];
        })
      )
    );
    expect(moving).toEqual([]);
  });

  test('borders of 2px replace the sides in high contrast', async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    expect(new Set(Object.values(await sides(page)))).toEqual(new Set(['none']));
    for (const selector of ['.ns-btn', '.ns-card[data-variant="default"]', '.ns-select']) {
      await expect(page.locator(selector).first()).toHaveCSS('border-top-width', '2px');
    }
  });

  test('paper has no sides', async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    await page.emulateMedia({ media: 'print', colorScheme });
    expect(new Set(Object.values(await sides(page)))).toEqual(new Set(['none']));
  });

  for (const id of RAISED) {
    test(`${id}: every state @zoom`, async ({ page, colorScheme }) => {
      await open(page, colorScheme);
      await expect(family(page, id)).toHaveScreenshot(`${id}.png`);
    });
  }

  test('the straight edges of the sides stay sharp @zoom', async ({ page, colorScheme }) => {
    await open(page, colorScheme);
    for (
      const [id, name, face] of [
        ['button', 'md primary rest', '.ns-btn'],
        ['button', 'md secondary hover', '.ns-btn'],
        ['button', 'group secondary', '.ns-button-group'],
        ['select', 'rest', '.ns-field__control'],
        ['card', 'rest', '.ns-card'],
        ['card', 'selected', '.ns-card'],
      ] as const
    ) {
      const element = family(page, id).locator(`[data-case="${name}"] ${face}`).first();
      await element.scrollIntoViewIfNeeded();
      const box = await element.boundingBox();
      if (!box) throw new Error(`${id} ${name} has no box`);
      const picture = Buffer.from(await page.screenshot({ scale: 'device' })).toString('base64');
      // One line of pixels across the left side and one across the bottom side, up to the edge.
      const lines = await page.evaluate(async ({ picture, box }) => {
        const response = await fetch(`data:image/png;base64,${picture}`);
        const image = await createImageBitmap(await response.blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        const colors = (x: number, y: number, width: number, height: number) => {
          const { data } = context.getImageData(x, y, width, height);
          const found = new Set<string>();
          for (let i = 0; i < data.length; i += 4) found.add(data.slice(i, i + 3).join(' '));
          return [...found];
        };
        const at = (value: number) => Math.round(value * devicePixelRatio);
        const depth = at(10);
        return {
          left: colors(at(box.x) - 1 - depth, at(box.y + box.height / 2), depth, 1),
          bottom: colors(at(box.x + box.width / 2), at(box.y + box.height) + 1, 1, depth),
        };
      }, { picture, box });
      // The page and the side, with no color between them.
      expect(lines.left, `${id} ${name}, left`).toHaveLength(2);
      expect(lines.bottom, `${id} ${name}, bottom`).toHaveLength(2);
    }
  });
});
