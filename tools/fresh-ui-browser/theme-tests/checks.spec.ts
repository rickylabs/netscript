import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { color, family, open, state, styles } from './page.ts';

type Box = Readonly<Record<'x' | 'y' | 'width' | 'height', number>>;

/** Width of the left side of a raised surface. */
const side = async (element: Locator): Promise<string> => {
  const { content, width } = await styles(element, ['content', 'width'], '::before');
  return content === 'none' ? 'none' : width;
};

/** The different colors of a part of the page, as drawn. */
async function colors(page: Page, element: Locator, inset = 0): Promise<string[]> {
  const box = await boxOf(element);
  return colorsIn(page, {
    x: box.x + inset,
    y: box.y + inset,
    width: box.width - 2 * inset,
    height: box.height - 2 * inset,
  });
}

async function boxOf(element: Locator): Promise<Box> {
  await element.first().scrollIntoViewIfNeeded();
  const box = await element.first().boundingBox();
  if (!box) throw new Error('The element has no box');
  return box;
}

async function colorsIn(page: Page, clip: Box): Promise<string[]> {
  const picture = await page.screenshot({ clip });
  return page.evaluate(async (picture) => {
    const response = await fetch(`data:image/png;base64,${picture}`);
    const image = await createImageBitmap(await response.blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const found = new Set<string>();
    for (let i = 0; i < data.length; i += 4) {
      found.add(data.slice(i, i + 3).join(' '));
    }
    return [...found];
  }, Buffer.from(picture).toString('base64'));
}

test.beforeEach(({ page, colorScheme }) => open(page, colorScheme));

test('axe finds nothing on the page with all families', async ({ page }) => {
  test.setTimeout(120_000);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target).join(', ')}`),
  ).toEqual([]);
});

test.describe('raised surfaces', { tag: '@one-width' }, () => {
  test('a raised surface contains no other raised surface', async ({ page }) => {
    const card = state(page, 'nested', 'card');
    const inside = card.locator('.ns-card__body').first();
    expect(await side(card.locator('.ns-card'))).toBe('3px');
    for (const selector of ['.ns-btn', '.ns-button-group', '.ns-field__control', '.ns-card']) {
      expect(await side(inside.locator(selector)), selector).toBe('0px');
    }
    for (const button of await state(page, 'card', 'with actions').locator('.ns-btn').all()) {
      expect(await side(button)).toBe('0px');
    }
  });

  test('a layer in a card raises its surfaces again', async ({ page }) => {
    const dialog = state(page, 'nested', 'card').locator('dialog');
    expect(await side(dialog.locator('[data-part="action"]'))).toBe('3px');
    for (const name of ['right', 'bottom']) {
      expect(await side(state(page, 'sheet', name).locator('.ns-btn'))).toBe('3px');
    }
  });

  test('a split button tells its state with its sides', async ({ page }) => {
    for (const variant of ['primary', 'secondary']) {
      for (
        const [name, width] of [
          ['rest', '3px'],
          ['hover', '6px'],
          ['open', '3px'],
          ['pressed', '0px'],
          ['disabled', '0px'],
          ['loading', '0px'],
        ]
      ) {
        const group = state(page, 'button', `group ${variant} ${name}`).locator('.ns-button-group');
        expect(await side(group), `${variant} ${name}`).toBe(width);
        if (name === 'rest' || name === 'hover' || name === 'pressed') continue;
        await group.hover({ force: true });
        expect(await side(group), `${variant} ${name} under the pointer`).toBe(width);
      }
    }
  });

  test('the chosen button of a group keeps its frame under the pointer', async ({ page }) => {
    const frame = {
      'border-top-color': await color(page, 'var(--ns-fg)'),
      'background-color': await color(page, 'var(--ns-secondary)'),
    };
    for (const variant of ['primary', 'secondary']) {
      for (const name of ['chosen', 'chosen hover']) {
        const chosen = state(page, 'button', `group ${variant} ${name}`)
          .locator('[aria-pressed="true"]');
        expect(await styles(chosen, ['border-top-color', 'background-color']), `${variant} ${name}`)
          .toEqual(frame);
      }
    }
  });

  test('the focus ring in a group keeps its space beside the next button', async ({ page }) => {
    const [background] = await colorsIn(page, { x: 1, y: 1, width: 1, height: 1 });
    for (const [name, position] of [['first', 'first-child'], ['second', 'last-child']] as const) {
      const button = state(page, 'button', `group primary focus ${name}`)
        .locator(`.ns-btn:${position}`);
      const { x, y, width, height } = await boxOf(button);
      const space = {
        x: name === 'first' ? x + width : x - 2,
        y: y + 4,
        width: 2,
        height: height - 8,
      };
      expect(await colorsIn(page, space), name).toEqual([background]);
    }
  });

  test('an open select is flat and has a frame', async ({ page }) => {
    const open = state(page, 'select', 'open');
    expect(await side(open.locator('.ns-field__control'))).toBe('0px');
    expect(await styles(open.locator('.ns-select'), ['border-top-color'])).toEqual({
      'border-top-color': await color(page, 'var(--ns-fg)'),
    });
  });

  test('a chosen card keeps both sides in the signal color', async ({ page }) => {
    for (const name of ['selected', 'selected hover', 'selected focus']) {
      const card = state(page, 'card', name).locator('.ns-card');
      for (
        const [pseudo, edge, depth] of [
          ['::before', 'left', 'width'],
          ['::after', 'bottom', 'height'],
        ] as const
      ) {
        const style = await styles(card, ['background-color', depth], pseudo);
        expect(style, `${name}, ${edge}`).toEqual({
          'background-color': await color(page, `var(--ns-depth-${edge}-signal)`),
          [depth]: '6px',
        });
      }
    }
  });
});

test('each tone of a badge has the fill and the text of the design', {
  tag: '@one-width',
}, async ({ page }) => {
  for (
    const [variant, fill, text] of [
      ['primary', '--ns-accent-subtle', '--ns-accent-text'],
      ['secondary', '--ns-depth-track', '--ns-muted-fg'],
      ['info', '--ns-info-subtle', '--ns-info-text'],
      ['success', '--ns-success-subtle', '--ns-success-text'],
      ['warning', '--ns-warning-subtle', '--ns-warning-text'],
      ['destructive', '--ns-destructive-subtle', '--ns-destructive-text'],
      ['muted', '--ns-depth-track', '--ns-muted-fg'],
    ] as const
  ) {
    const badge = state(page, 'badge', `subtle ${variant}`).locator('.ns-badge');
    const ink = await color(page, `var(${text})`);
    expect(await styles(badge, ['background-color', 'color', 'border-top-width']), variant)
      .toEqual({
        'background-color': await color(page, `var(${fill})`),
        color: ink,
        'border-top-width': '0px',
      });
    expect(await styles(badge.locator('.ns-badge__dot'), ['background-color', 'width', 'height']))
      .toEqual({ 'background-color': ink, width: '8px', height: '8px' });
    const [box, dot, label] = [
      await boxOf(badge),
      await boxOf(badge.locator('.ns-badge__dot')),
      await boxOf(badge.locator('[data-part="label"]')),
    ];
    expect(box.height, variant).toBe(26);
    expect(dot.x - box.x, variant).toBeCloseTo(9, 1);
    expect(label.x - dot.x - dot.width, variant).toBeCloseTo(7, 1);
    expect(box.x + box.width - label.x - label.width, variant).toBeCloseTo(10, 1);
  }
});

test(
  'every focused control has a ring of 2px',
  { tag: '@one-width' },
  async ({ page }) => {
    const ring = await color(page, 'var(--ns-ring)');
    const rings = await page.evaluate(() =>
      [...document.querySelectorAll('[data-case*="focus"], [data-case="states"]')].map((item) => ({
        name: `${item.closest('[data-family]')?.getAttribute('data-family')} ${
          item.getAttribute('data-case')
        }`,
        found: [...item.querySelectorAll('*')].flatMap((element) => {
          const style = getComputedStyle(element);
          // The input of a checkbox is invisible. The box beside it has the ring.
          return style.outlineStyle === 'none' || style.opacity === '0' ? [] : [
            `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`,
          ];
        }),
      }))
    );
    expect(rings.length).toBeGreaterThan(20);
    for (const { name, found } of rings) {
      // The ring of a menu row lies inside the row, with 2px between the ring and the edge.
      expect(found, name).toEqual([`solid 2px ${ring} ${name === 'menu states' ? '-4px' : '2px'}`]);
    }
  },
);

test(
  'a read-only field does not react to the pointer',
  { tag: '@one-width' },
  async ({ page }) => {
    const look = (name: string) =>
      styles(state(page, 'input', name).locator('.ns-input'), [
        'background-color',
        'background-image',
        'border-color',
      ]);
    expect(await look('read-only hover')).toEqual(await look('read-only'));
    expect(await look('hover')).not.toEqual(await look('rest'));
  },
);

test.describe('contrast of controls', { tag: '@one-width' }, () => {
  /** The contrast of two opaque colors, as WCAG defines it. */
  const contrast = (first: string, second: string): number => {
    const [dark, light] = [first, second].map((color) => {
      const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map((part) => {
        const value = Number(part) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    }).sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  };

  test('the border of a field has 3:1 with the page', async ({ page }) => {
    const background = await color(page, 'var(--ns-bg)');
    for (
      const [id, names, selector] of [
        ['input', ['rest', 'hover'], '.ns-input, .ns-textarea'],
        ['select', ['rest', 'hover'], '.ns-select'],
      ] as const
    ) {
      for (const name of names) {
        for (const field of await state(page, id, name).locator(selector).all()) {
          const border = await styles(field, ['border-top-width', 'border-top-color']);
          expect(border['border-top-width'], `${id} ${name}`).toBe('1px');
          expect(contrast(border['border-top-color'], background), `${id} ${name}`)
            .toBeGreaterThanOrEqual(3);
        }
      }
    }
    const area = await styles(page.locator('.ns-textarea').first(), ['border-top-color']);
    expect(contrast(area['border-top-color'], background)).toBeGreaterThanOrEqual(3);
  });

  test('a disabled switch shows its position', async ({ page, colorScheme }) => {
    const found = [];
    for (const name of ['off disabled', 'on disabled']) {
      const item = state(page, 'switch', name);
      found.push([
        (await styles(item.locator('.ns-switch__thumb'), ['background-color']))['background-color'],
        (await styles(item.locator('.ns-switch__track'), ['background-color']))['background-color'],
      ]);
    }
    expect(found[1]).toEqual(found[0]);
    expect(contrast(found[1][0], found[1][1])).toBeGreaterThanOrEqual(
      // Disabled controls are exempt from WCAG 1.4.11; light mode uses the shared faint thumb (2.53:1).
      colorScheme === 'dark' ? 3 : 2.5,
    );
  });
});

test.describe('motion', { tag: '@one-width' }, () => {
  test('nothing moves with reduced motion', async ({ page }) => {
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll('[data-family] *')].flatMap((element) =>
        [undefined, '::before', '::after', '::backdrop'].flatMap((pseudo) => {
          const style = getComputedStyle(element, pseudo);
          const lasts = (value: string) =>
            value.split(',').some((part) => parseFloat(part) > 0.001);
          const moves = /all|transform|top|left|width|height|translate|scale|rotate|shadow/;
          return (lasts(style.transitionDuration) && moves.test(style.transitionProperty)) ||
              (style.animationName !== 'none' && lasts(style.animationDuration))
            ? [`${element.className} ${pseudo ?? ''}`]
            : [];
        })
      )
    );
    expect(moving).toEqual([]);
  });

  test('a press takes 80ms and every other change 180ms', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const duration = async (element: Locator) =>
      (await styles(element, ['transition-duration'], '::before'))['transition-duration'];
    for (
      const [id, name, surface] of [
        ['button', 'md primary', '.ns-btn'],
        ['button', 'group primary', '.ns-button-group'],
        ['select', '', '.ns-field__control'],
      ]
    ) {
      expect(await duration(state(page, id, `${name} pressed`.trim()).locator(surface)), name)
        .toBe('0.08s');
      expect(await duration(state(page, id, `${name} hover`.trim()).locator(surface)), name)
        .toBe('0.18s');
    }
  });
});

test.describe('high contrast', { tag: '@one-width' }, () => {
  test.beforeEach(({ page, colorScheme }) =>
    page.emulateMedia({ forcedColors: 'active', colorScheme })
  );

  test('borders of 2px replace the sides', async ({ page }) => {
    const gray = await color(page, 'GrayText');
    const found = await page.evaluate(() => {
      const raised = '.ns-btn, .ns-card, .ns-field__control, .ns-button-group';
      const sides = [...document.querySelectorAll(raised)].filter((element) =>
        ['::before', '::after'].some((pseudo) => {
          const style = getComputedStyle(element, pseudo);
          return style.content !== 'none' && style.clipPath !== 'none';
        })
      ).map((element) => element.className);
      const bordered = [
        '.ns-btn:not([data-variant="ghost"], [data-variant="link"], [data-part="cancel"])',
        '.ns-card[data-variant="default"]',
        '.ns-input',
        '.ns-select',
        '.ns-textarea',
        '.ns-checkbox__indicator',
        '.ns-switch__track',
        '[popover][data-part="content"]',
        'dialog[data-part="content"]:not([data-side])',
      ].flatMap((selector) =>
        [...document.querySelectorAll(selector)].map((element) => {
          const style = getComputedStyle(element);
          const control = element.previousElementSibling ?? element;
          return {
            name: `${element.closest('[data-case]')?.getAttribute('data-case')} ${selector}`,
            width: style.borderTopWidth,
            color: style.borderTopColor,
            disabled:
              (element.matches('.ns-checkbox__indicator, .ns-switch__track') ? control : element)
                .matches(':disabled, [aria-disabled="true"]:not([data-state="loading"])'),
          };
        })
      );
      return { sides, bordered };
    });
    expect(found.sides).toEqual([]);
    expect(found.bordered.length).toBeGreaterThan(100);
    expect(found.bordered.filter(({ width }) => width !== '2px')).toEqual([]);
    const disabled = found.bordered.filter((item) => item.disabled);
    expect(disabled.length).toBeGreaterThan(20);
    expect(disabled.filter((item) => item.color !== gray)).toEqual([]);
  });

  test('a checkbox shows its three states', async ({ page }) => {
    for (const name of ['rest', 'hover', 'disabled']) {
      const signs = [];
      for (const value of ['off', 'on', 'mixed']) {
        const box = state(page, 'checkbox', `${value} ${name}`).locator('.ns-checkbox__indicator');
        signs.push((await colors(page, box, 3)).length > 1);
        const { visibility } = await styles(box.locator('svg'), ['visibility']);
        expect(visibility, `${value} ${name}`).toBe(value === 'on' ? 'visible' : 'hidden');
      }
      expect(signs, name).toEqual([false, true, true]);
    }
  });

  test('only the chosen radio has a dot, also after an error', async ({ page }) => {
    const group = state(page, 'radio', 'group').locator('.ns-radio-group');
    for (const name of ['valid', 'invalid']) {
      await group.evaluate((element, name) => element.setAttribute('data-state', name), name);
      const dots = [];
      for (const radio of await group.locator('[data-part="indicator"]').all()) {
        dots.push((await colors(page, radio, 8)).length > 1);
      }
      expect(dots, name).toEqual([true, false]);
    }
  });

  test('a loading button shows its spinner', async ({ page }) => {
    for (const size of ['sm', 'md', 'lg']) {
      for (const variant of ['primary', 'secondary', 'ghost', 'destructive']) {
        const spinner = state(page, 'button', `${size} ${variant} loading`)
          .locator('.ns-spinner');
        expect((await colors(page, spinner)).length, `${size} ${variant}`)
          .toBeGreaterThan(1);
      }
    }
  });

  test('a chosen card has the stronger frame', async ({ page }) => {
    for (const name of ['selected', 'selected hover', 'selected focus']) {
      const card = state(page, 'card', name).locator('.ns-card');
      const line = {
        'border-top-width': '2px',
        'border-top-color': await color(page, 'Highlight'),
      };
      expect(await styles(card, ['border-top-width', 'border-top-color']), name)
        .toEqual(line);
      expect(await styles(card, ['border-top-width', 'border-top-color'], '::before'), name)
        .toEqual(line);
    }
    expect(await side(state(page, 'card', 'rest').locator('.ns-card'))).toBe('none');
  });

  test('every badge has a frame and keeps its square', async ({ page }) => {
    const text = await color(page, 'CanvasText');
    for (const emphasis of ['subtle', 'strong', 'outline']) {
      const badge = state(page, 'badge', `${emphasis} success`).locator('.ns-badge');
      expect(await styles(badge, ['height', 'border-top-width', 'border-top-color']), emphasis)
        .toEqual({ height: '26px', 'border-top-width': '2px', 'border-top-color': text });
      expect(await styles(badge.locator('.ns-badge__dot'), ['background-color']), emphasis)
        .toEqual({ 'background-color': text });
    }
  });

  test('the chosen button of a group has the color of a selection', async ({ page }) => {
    const highlight = await color(page, 'Highlight');
    for (const variant of ['primary', 'secondary']) {
      const group = state(page, 'button', `group ${variant} chosen`);
      const background = async (selector: string) =>
        (await styles(group.locator(selector), ['background-color']))['background-color'];
      expect(await background('[aria-pressed="true"]'), variant).toBe(highlight);
      expect(await background('.ns-btn:first-child'), variant).not.toBe(highlight);
    }
  });

  test('each size of a button keeps its padding', async ({ page }) => {
    const padding = async (size: string) =>
      parseFloat(
        (await styles(
          state(page, 'button', `${size} secondary rest`).locator('.ns-btn'),
          ['padding-left'],
        ))['padding-left'],
      );
    expect([await padding('sm'), await padding('md'), await padding('lg')])
      .toEqual([14, 18, 24]);
  });
});

test(
  'paper has no sides',
  { tag: '@one-width' },
  async ({ page, colorScheme }) => {
    await page.emulateMedia({ media: 'print', colorScheme });
    const raised = page.locator('.ns-btn, .ns-card, .ns-field__control, .ns-button-group');
    const contents = await raised.evaluateAll((elements) =>
      elements.flatMap((element) =>
        ['::before', '::after'].map((pseudo) => getComputedStyle(element, pseudo).content)
      )
    );
    expect(contents.length).toBeGreaterThan(100);
    expect([...new Set(contents)]).toEqual(['none']);
  },
);

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('every control reacts in an area of 44px', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))
      .toBe(true);
    const areas = await page.evaluate(() => {
      const controls =
        '.ns-btn:not([data-variant="link"]), .ns-choice, .ns-radio-group__option, [data-part="item"], .ns-input, .ns-select, .ns-textarea, [role="tab"]';
      return [...document.querySelectorAll<HTMLElement>(controls)].flatMap(
        (element) => {
          if (getComputedStyle(element).pointerEvents === 'none' || !element.offsetWidth) return [];
          element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          const box = element.getBoundingClientRect();
          const hit = (x: number, y: number) => element.contains(document.elementFromPoint(x, y));
          /** Pixels that react on a line through the middle of the control, up to 49. */
          const length = (reacts: (offset: number) => boolean) => {
            let [from, to] = [0, 0];
            while (from > -24 && reacts(from - 1)) from--;
            while (to < 24 && reacts(to + 1)) to++;
            return to - from + 1;
          };
          const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
          return [{
            name: `${element.closest('[data-family]')?.getAttribute('data-family')} ${
              element.closest('[data-case]')?.getAttribute('data-case')
            } ${element.className}`,
            width: length((offset) => hit(x + offset, y)),
            height: length((offset) => hit(x, y + offset)),
          }];
        },
      );
    });
    expect(areas.length).toBeGreaterThan(100);
    expect(areas.filter(({ width, height }) => width < 44 || height < 44))
      .toEqual([]);
  });

  test('what is visible keeps its size', async ({ page }) => {
    for (
      const [id, name, selector, width, height] of [
        ['button', 'sm primary rest', '.ns-btn', undefined, 36],
        ['button', 'group primary rest', '.ns-btn:last-child', 41, 44],
        ['checkbox', 'on rest', '.ns-checkbox__indicator', 20, 20],
        ['radio', 'on rest', '[data-part="indicator"]', 22, 22],
        ['switch', 'on rest', '.ns-switch__track', 44, 24],
      ] as const
    ) {
      const box = await state(page, id, name).locator(selector).first()
        .boundingBox();
      expect(box?.height, `${id} ${name}`).toBeCloseTo(height, 1);
      if (width) expect(box?.width, `${id} ${name}`).toBeCloseTo(width, 1);
    }
    // The surface of a menu row is 4px lower than the area that reacts.
    const row = state(page, 'menu', 'menu').locator('[data-part="item"]');
    expect(await styles(row, ['height', 'border-top-width', 'background-clip']))
      .toEqual({ height: '44px', 'border-top-width': '2px', 'background-clip': 'padding-box' });
  });
});

test('the straight edges of the sides stay sharp @zoom', async ({ page }) => {
  for (
    const [id, name, face] of [
      ['button', 'md primary rest', '.ns-btn'],
      ['button', 'md secondary hover', '.ns-btn'],
      ['button', 'group secondary rest', '.ns-button-group'],
      ['select', 'rest', '.ns-field__control'],
      ['card', 'rest', '.ns-card'],
      ['card', 'selected', '.ns-card'],
    ] as const
  ) {
    const element = family(page, id).locator(`[data-case="${name}"] ${face}`)
      .first();
    await element.scrollIntoViewIfNeeded();
    const box = await element.boundingBox();
    if (!box) throw new Error(`${id} ${name} has no box`);
    const picture = Buffer.from(await page.screenshot({ scale: 'device' }))
      .toString('base64');
    // One line of pixels across the left side and one across the bottom side, up to the edge.
    const lines = await page.evaluate(async ({ picture, box }) => {
      const response = await fetch(`data:image/png;base64,${picture}`);
      const image = await createImageBitmap(await response.blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const colors = (x: number, y: number, width: number, height: number) => {
        const { data } = context.getImageData(x, y, width, height);
        const found = new Set<string>();
        for (let i = 0; i < data.length; i += 4) {
          found.add(data.slice(i, i + 3).join(' '));
        }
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
