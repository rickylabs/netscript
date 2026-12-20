import { assertEquals, assertNotEquals } from '@std/assert';
import {
  checkStyleCoverage,
  checkStyles,
  fingerprint,
  readStyledComponents,
  sharedRules,
} from '../../scripts/style-coverage.ts';

const css = `/* The button */
.ns-btn {
  padding: var(--ns-space-2);
}

:root:where([data-theme='studio-utility'], [data-theme='studio'][data-flavor='utility']) {
  & .ns-btn {
    border-radius: 0;
  }
}

:where(:root[data-theme]:not([data-theme='ns-one'])) .ns-btn {
  gap: var(--ns-space-2);
}
`;
const contract = {
  props: { size: { kind: 'enum', values: ['sm', 'md'], description: 'Height.' } },
  attributes: { 'data-size': { values: ['sm', 'md'] } },
  parts: [{ name: 'root' }, { name: 'label' }],
  slots: [{ name: 'children', part: 'label' }],
} as const;

Deno.test('every style that a theme names covers every component', async () => {
  assertEquals(await checkStyles(), []);
});

Deno.test('every component with CSS says where to look at it', async () => {
  const components = await readStyledComponents();
  const places = new Map(components.map(({ name, place }) => [name, place]));
  assertEquals(
    places.get('toast'),
    'the component page /design-system/components/ of the docs',
  );
  assertEquals(places.has('form-control-styles'), true);
  assertEquals(places.has('theme-cupertino'), false);
  assertEquals(
    [...places.values()].some((place) => place.endsWith('" of the theme builder')),
    true,
  );
  assertEquals(new Set(components.map(({ fingerprint }) => fingerprint)).size, components.length);
});

Deno.test('the shared rules leave out comments and the rules of Studio Utility', () => {
  assertEquals(sharedRules(css), [
    '.ns-btn { padding: var(--ns-space-2);',
    ":where(:root[data-theme]:not([data-theme='ns-one'])) .ns-btn { gap: var(--ns-space-2);",
  ]);
});

Deno.test('a fingerprint changes with the look and not with the words', async () => {
  const before = await fingerprint(contract, [css]);
  const same = [
    fingerprint(contract, [
      css.replace('The button', 'A button').replace('radius: 0', 'radius: 1px'),
    ]),
    fingerprint({ ...contract, props: { size: { kind: 'enum', values: ['md', 'sm'] } } }, [css]),
  ];
  const changed = [
    fingerprint(contract, [css.replace('padding', 'margin')]),
    fingerprint(contract, [css.replace('gap', 'column-gap')]),
    fingerprint({ ...contract, parts: [...contract.parts, { name: 'icon' }] }, [css]),
    fingerprint({ ...contract, attributes: { 'data-size': { values: ['sm'] } } }, [css]),
    fingerprint({ ...contract, props: { size: { kind: 'enum', values: ['sm'] } } }, [css]),
    fingerprint({ ...contract, slots: [] }, [css]),
  ];
  for (const result of same) assertEquals(await result, before);
  for (const result of changed) assertNotEquals(await result, before);
});

Deno.test('the check names new, changed and removed components', () => {
  const place = 'the screen "orders" of the theme builder';
  const components = ['badge', 'button', 'card'].map((name) => ({
    name,
    fingerprint: 'now',
    place,
  }));
  assertEquals(
    checkStyleCoverage('cupertino', { badge: 'now', button: 'before', menu: 'now' }, components),
    [
      'cupertino: "button" changed since somebody looked at it. Look at the screen "orders" of the theme builder, then run: deno task styles:seen cupertino button',
      'cupertino: "card" is not in the list. Look at the screen "orders" of the theme builder, then run: deno task styles:seen cupertino card',
      'cupertino: "menu" is no component with CSS any more. Run: deno task styles:seen cupertino menu',
    ],
  );
});
