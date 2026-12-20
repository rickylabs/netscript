import { assertEquals, assertThrows } from '@std/assert';
import type { RegistryItem } from '../../registry-v2.ts';
import { getStyleSheets, joinStyleSheet, validateRegistry } from '../../registry-v2.ts';

const PATH = 'styles/own/button.css';

function style(sheets: unknown, overrides: Partial<RegistryItem> = {}): RegistryItem {
  return {
    name: 'style-own',
    type: 'registry:style',
    files: [{ path: PATH, type: 'registry:style' }],
    meta: { components: {}, netscriptStyleSheets: sheets },
    ...overrides,
  };
}

Deno.test('a style names one stylesheet of its own for each component that it changes', () => {
  assertEquals(getStyleSheets(style({ button: PATH })), { button: PATH });
  assertEquals(getStyleSheets(style(undefined)), {});
  assertEquals(getStyleSheets({ name: 'button', type: 'registry:ui' }), {});
});

Deno.test('a registry with a broken stylesheet map does not validate', () => {
  const targeted = { path: PATH, type: 'registry:style' as const, target: '@assets/button.css' };
  const cases: readonly (readonly [RegistryItem, string])[] = [
    [style({ button: 'styles/own/card.css' }), 'must be a CSS file of this item'],
    [style({ button: 1 }), 'must be a CSS file of this item'],
    [style([PATH]), 'must map component items'],
    [style({ button: PATH, card: PATH }), 'is used twice'],
    [style({ button: PATH }, { files: [targeted] }), 'must not have a target'],
    [
      style({ button: PATH }, { meta: { netscriptStyleSheets: { button: PATH } } }),
      'only valid on a source registry:style item',
    ],
  ];
  for (const [item, message] of cases) {
    assertThrows(() => validateRegistry({ items: [item] }), Error, message);
  }
});

Deno.test('the rules of the style follow the rules of the component', () => {
  assertEquals(joinStyleSheet('.a {}\n\n', '\n:root .a {}\n\n'), '.a {}\n\n:root .a {}\n');
});
