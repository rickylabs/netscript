import { assert, assertEquals, assertNotEquals } from '@std/assert';
import {
  checkStyleCoverage,
  checkStyles,
  fingerprint,
  readStyledComponents,
  sharedRules,
} from '../../scripts/style-coverage.ts';
import { getStyleSheets } from '../../registry-v2.ts';
import type { ContractProp } from '../../src/contracts/component-contract.ts';
import type { Registry } from '../../src/registry/registry-contract.ts';

const registry: Registry = JSON.parse(
  await Deno.readTextFile(new URL('../../registry.json', import.meta.url)),
);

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

@media (max-width: 40rem) {
  .ns-btn {
    inline-size: 100%;
  }
  :root:where([data-theme='studio-utility']) .ns-btn {
    border-radius: 0;
  }
}

@container (width < 20rem) {
  :root:where([data-theme='studio-utility']) .ns-btn {
    border-radius: 0;
  }
}
`;
const contract = {
  props: {
    size: { kind: 'enum', values: ['sm', 'md', 'lg'], description: 'Height.' },
    height: { kind: 'number', default: 320 },
    onPress: { kind: 'callback' },
  },
  attributes: { 'data-size': { values: ['sm', 'md', 'lg'], plannedValues: ['lg'] } },
  parts: [{ name: 'root' }, { name: 'label' }],
  slots: [{ name: 'children', part: 'label' }],
} as const;

Deno.test('every style that a theme names covers every component', async () => {
  assertEquals(await checkStyles(), []);
});

Deno.test('Tactile ships a style for every installable component stylesheet', () => {
  const tactile = registry.items.find((item) => item.name === 'style-tactile')!;
  const targets = registry.items.filter((item) =>
    item.type !== 'registry:theme' &&
    item.files?.some((file) => file.path.endsWith('.css') && file.target?.startsWith('@assets/'))
  );
  assertEquals(Object.keys(getStyleSheets(tactile)).sort(), targets.map(({ name }) => name).sort());
});

Deno.test('ui:add finds a source for every component in the default style', () => {
  const style = registry.items.find((item) => item.name === 'style-utility')!;
  const sources = Object.keys(style.meta?.components as Readonly<Record<string, string>>);
  const components = registry.items.filter(({ type }) =>
    type === 'registry:component' || type === 'registry:ui' || type === 'registry:block'
  );
  assertEquals(components.map(({ name }) => name).filter((name) => !sources.includes(name)), []);
});

Deno.test('a theme that names a style needs a list with every component', async () => {
  const components = await readStyledComponents(registry);
  const named = {
    ...registry,
    items: registry.items.map((item) => ({
      ...item,
      meta: {
        ...item.meta,
        preset: item.name === 'theme-cupertino' ? { style: 'style-cupertino' } : undefined,
      },
    })),
  };
  const list = Object.fromEntries(components.map(({ name, fingerprint }) => [name, fingerprint]));
  assertEquals(await checkStyles(named, () => Promise.resolve(list)), []);
  const { button: _button, ...rest } = list;
  const findings = await checkStyles(named, () => Promise.resolve({ ...rest, input: 'before' }));
  assertEquals(findings.map((line) => /^cupertino: "([^"]+)" (is not|changed)/.exec(line)?.[1]), [
    'button',
    'input',
  ]);
});

Deno.test('the components are the contracts that ship and the shared stylesheets', async () => {
  const components = await readStyledComponents(registry);
  const places = new Map(components.map(({ name, place }) => [name, place]));
  assertEquals(places.get('toast'), 'the component page /design-system/components/ of the docs');
  for (const name of ['input', 'icon-button', 'dialog', 'form-control-styles']) {
    assert(places.has(name), name);
  }
  for (const name of ['theme-cupertino', 'style-utility']) assert(!places.has(name), name);
  assert([...places.values()].some((place) => place.endsWith('" of the theme builder')));
  const withStyle = {
    ...registry,
    items: [...registry.items, {
      name: 'style-cupertino',
      type: 'registry:style',
      files: [{
        path: 'packages/fresh-ui/registry/components/ui/button.css',
        type: 'registry:file',
      }],
      meta: { components: {} },
    }],
  } as Registry;
  assertEquals((await readStyledComponents(withStyle)).length, components.length);
});

Deno.test('the shared rules leave out comments and the rules of Studio Utility', () => {
  assertEquals(sharedRules(css), [
    '.ns-btn { padding: var(--ns-space-2); }',
    ":where(:root[data-theme]:not([data-theme='ns-one'])) .ns-btn { gap: var(--ns-space-2); }",
    '@media (max-width: 40rem) { .ns-btn { inline-size: 100%; } }',
  ]);
});

Deno.test('a fingerprint changes with the look and not with the words', async () => {
  const before = await fingerprint(contract, [css]);
  const size = contract.attributes['data-size'];
  const withSize = (change: Partial<ContractProp>) => ({
    ...contract,
    props: { ...contract.props, size: { ...contract.props.size, ...change } },
  });
  const same = [
    fingerprint(contract, [
      css.replace('The button', 'A button').replaceAll('radius: 0', 'radius: 1px'),
    ]),
    fingerprint(withSize({ values: ['md', 'sm'] }), [css]),
    fingerprint(withSize({ default: 'sm' }), [css]),
  ];
  const changed = [
    fingerprint(contract, [css.replace('padding', 'margin')]),
    fingerprint(contract, [css.replace('gap', 'column-gap')]),
    fingerprint(contract, [css.replace('100%', '50%')]),
    fingerprint({ ...contract, parts: [...contract.parts, { name: 'icon' }] }, [css]),
    fingerprint({ ...contract, attributes: { 'data-size': { values: ['sm'] } } }, [css]),
    fingerprint(
      { ...contract, attributes: { 'data-size': { values: ['sm', 'md', 'lg'] } } },
      [css],
    ),
    fingerprint(withSize({ values: ['sm'] }), [css]),
    fingerprint(
      { ...contract, props: { ...contract.props, height: { kind: 'number', default: 517 } } },
      [css],
    ),
    fingerprint(
      { ...contract, attributes: { 'data-size': { ...size, parts: ['label'] } } },
      [css],
    ),
    fingerprint({ ...contract, slots: [{ name: 'children', part: 'root' }] }, [css]),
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
      'cupertino: "menu" is no component any more. Run: deno task styles:seen cupertino menu',
    ],
  );
});
