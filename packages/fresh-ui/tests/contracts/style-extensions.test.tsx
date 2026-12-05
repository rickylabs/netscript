import { assert, assertEquals, assertThrows } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import freshUiRegistry from '../../registry.json' with { type: 'json' };
import type { ComponentContract, StyleExtension } from '../../contracts.ts';
import { componentContracts } from '../../contracts.ts';
import {
  getStyleExtensions,
  type RegistryItem,
  STYLE_EXTENSIONS_META_KEY,
  validateRegistry,
  validateRegistryItem,
} from '../../registry-v2.ts';
import { normalizeStyleExtensionName } from '../../src/registry/style-extensions.ts';
import { renderViolations } from './contract-render.ts';
import {
  browserAdapterViolations,
  extensionCatalogViolations,
  providerContractViolations,
  providerRegistrationViolations,
  registeredStyleExtensions,
} from './style-harness.ts';
import type { ContractRenderFixture, ContractStyleProvider } from './style-provider.ts';
import { contractStyleProviders } from './style-providers.ts';
import { sourceStyleRegistrations } from './styles.ts';

const registry = validateRegistry(freshUiRegistry);
const canonical = componentContracts.components;
const utility = contractStyleProviders.find((provider) => provider.style === 'Utility')!;

/** An unregistered source style used only as checker input; never registered or browsed. */
function syntheticStyle(extensions: readonly unknown[], name = 'style-synthetic'): RegistryItem {
  return {
    name,
    type: 'registry:style',
    meta: { components: {}, [STYLE_EXTENSIONS_META_KEY]: extensions },
  };
}

const declared: readonly StyleExtension[] = [
  {
    component: 'button',
    name: 'x-denseRows',
    type: 'boolean',
    default: false,
    'maps-to': 'data-x-dense-rows',
  },
  {
    component: 'button',
    name: 'x-tone',
    type: 'string',
    default: 'quiet',
    'maps-to': 'data-x-tone',
  },
  { component: 'button', name: 'x-weight', type: 'number', default: 1, 'maps-to': 'data-x-weight' },
  { component: 'button', name: 'x-badge', type: 'slot', default: null, 'maps-to': 'slot:x-badge' },
  {
    component: 'button',
    name: 'x-HTMLArt',
    type: 'block',
    default: '',
    'maps-to': 'block:style-synthetic/x-html-art',
  },
];
const synthetic = getStyleExtensions(syntheticStyle(declared));
const buttonContract = canonical.find((contract) => contract.name === 'button')!;
const buttonFixture: ContractRenderFixture = utility.fixtures.find((fixture) =>
  fixture.component === 'button'
)!;
const buttonHtml = render(<>{buttonFixture.render!()}</>);
const enabled = (html: string, extra: string) =>
  html.replace('data-part="root"', `data-part="root" ${extra}`);
const withPart = (html: string, part: string) =>
  html.replace(/<\/button>/, `<span data-scope="button" data-part="${part}"></span></button>`);

Deno.test('registered Utility declares an explicit empty list that reaches the checker end to end', () => {
  const item = registry.items.find((candidate) => candidate.name === 'style-utility')!;
  assertEquals(item.meta?.[STYLE_EXTENSIONS_META_KEY], []);
  assertEquals(getStyleExtensions(item), []);
  assertEquals(
    registeredStyleExtensions(sourceStyleRegistrations, registry.items).get('Utility'),
    [],
  );
  assertEquals(utility.extensions, []);
  assertEquals(extensionCatalogViolations(canonical, utility.extensions), []);
  assertEquals(providerContractViolations(canonical, utility.contracts), []);
  assertEquals(
    renderViolations(buttonContract, buttonFixture, buttonHtml, true, utility.extensions),
    [],
  );
  // Absence also reads as an empty list on a source style.
  assertEquals(
    getStyleExtensions({ name: 's', type: 'registry:style', meta: { components: {} } }),
    [],
  );
});

Deno.test('every registration has exactly one provider and one browser adapter', () => {
  assertEquals(
    providerRegistrationViolations(
      sourceStyleRegistrations,
      contractStyleProviders,
      registry.items,
    ),
    [],
  );
  assertEquals(browserAdapterViolations(sourceStyleRegistrations, ['Utility']), []);
  const ghost = [...sourceStyleRegistrations, { id: 'Ghost', registryItem: 'style-utility' }];
  assertEquals(providerRegistrationViolations(ghost, contractStyleProviders, registry.items), [
    'Ghost: missing provider',
  ]);
  assertEquals(browserAdapterViolations(ghost, ['Utility']), ['Ghost: missing browser adapter']);
  assertEquals(browserAdapterViolations(sourceStyleRegistrations, ['Utility', 'Ghost']), [
    'Ghost: browser adapter is not registered',
  ]);
  assertEquals(
    providerRegistrationViolations(
      sourceStyleRegistrations,
      [...contractStyleProviders, utility],
      registry.items,
    ),
    ['Utility: duplicate provider'],
  );
  assertEquals(
    providerRegistrationViolations(sourceStyleRegistrations, [...contractStyleProviders, {
      style: 'Stray',
      registryItem: 'style-utility',
    }], registry.items),
    ['Stray: provider is not registered'],
  );
  for (
    const [registryItem, reason] of [
      ['surface-styles', 'is not a source registry:style'],
      [
        registry.items.find((item) => item.type === 'registry:theme')!.name,
        'is not a source registry:style',
      ],
      ['missing-style', 'missing registry item missing-style'],
    ] as const
  ) {
    const wrong = [{ id: 'Utility', registryItem }];
    const errors = providerRegistrationViolations(
      wrong,
      [{ style: 'Utility', registryItem }],
      registry.items,
    );
    assert(errors.some((error) => error.includes(reason)), `${registryItem}: ${errors.join('; ')}`);
  }
});

Deno.test('the adapter normalizes names and derives the only legal targets', () => {
  assertEquals(synthetic.map((extension) => extension['maps-to']), [
    'data-x-dense-rows',
    'data-x-tone',
    'data-x-weight',
    'slot:x-badge',
    'block:style-synthetic/x-html-art',
  ]);
  assertEquals(normalizeStyleExtensionName('x-denseRows'), 'x-dense-rows');
  assertEquals(normalizeStyleExtensionName('x-HTMLArt'), 'x-html-art');
  assertEquals(normalizeStyleExtensionName('x-row2Col'), 'x-row2-col');
  assert(Object.isFrozen(synthetic) && synthetic.every(Object.isFrozen));
  assertEquals(extensionCatalogViolations(canonical, synthetic), []);
  validateRegistryItem(syntheticStyle(declared));
});

Deno.test('malformed declarations, foreign scopes and nonempty structural defaults are rejected', () => {
  const base = declared[0];
  const cases: readonly [string, unknown][] = [
    ['must be an object', 'x-dense'],
    ['exactly the fields', {
      component: 'button',
      name: 'x-a',
      type: 'boolean',
      'maps-to': 'data-x-a',
    }],
    ['exactly the fields', { ...base, extra: true }],
    ['lower-kebab component', { ...base, component: 'Button' }],
    ['must start with x-', { ...base, name: 'dense', 'maps-to': 'data-dense' }],
    ['must normalize', { ...base, name: 'x-dense_rows', 'maps-to': 'data-x-dense_rows' }],
    ['must normalize', { ...base, name: 'x--dense', 'maps-to': 'data-x--dense' }],
    ['type must be one of', { ...base, type: 'enum' }],
    ['default must be a boolean', { ...base, default: 'false' }],
    ['default must be a string', { ...declared[1], default: 0 }],
    ['finite number', { ...declared[2], default: Number.POSITIVE_INFINITY }],
    ['finite number', { ...declared[2], default: Number.NaN }],
    ['null or empty', { ...declared[3], default: 'Badge' }],
    ['null or empty', { ...declared[4], default: 'Art' }],
    ['maps-to must be data-x-dense-rows', { ...base, 'maps-to': 'data-x-denserows' }],
    ['maps-to must be data-x-dense-rows', { ...base, 'maps-to': 'data-variant' }],
    ['maps-to must be slot:x-badge', { ...declared[3], 'maps-to': 'slot:badge' }],
    ['maps-to must be block:style-synthetic/x-html-art', {
      ...declared[4],
      'maps-to': 'block:style-other/x-html-art',
    }],
  ];
  for (const [message, entry] of cases) {
    assertThrows(() => getStyleExtensions(syntheticStyle([entry])), Error, message);
    assertThrows(() => validateRegistryItem(syntheticStyle([entry])), Error, message);
  }
  assertThrows(
    () => getStyleExtensions(syntheticStyle('nope' as unknown as unknown[])),
    Error,
    'must be an array',
  );
  // Distinct spellings that normalize to one target are duplicates.
  assertThrows(
    () => getStyleExtensions(syntheticStyle([base, { ...base, name: 'x-dense-rows' }])),
    Error,
    'duplicate style extension button/x-dense-rows',
  );
});

Deno.test('the field is invalid on CSS support styles, themes and every other item type', () => {
  for (
    const item of [
      registry.items.find((candidate) => candidate.name === 'surface-styles')!,
      registry.items.find((candidate) => candidate.type === 'registry:theme')!,
      registry.items.find((candidate) => candidate.name === 'button')!,
    ]
  ) {
    const tagged = { ...item, meta: { ...item.meta, [STYLE_EXTENSIONS_META_KEY]: [] } };
    assertThrows(() => getStyleExtensions(tagged), Error, 'only valid on a source registry:style');
    assertThrows(
      () => validateRegistryItem(tagged),
      Error,
      'only valid on a source registry:style',
    );
  }
});

Deno.test('two source styles declaring one extension must promote it to the base', () => {
  const other = syntheticStyle([{ ...declared[0], name: 'x-dense-rows' }], 'style-other');
  assertThrows(
    () =>
      validateRegistry({
        name: 'r',
        homepage: 'https://example.com',
        items: [syntheticStyle(declared), other],
      }),
    Error,
    'promote it to the base contract',
  );
});

Deno.test('declarations cannot target unknown components or collide with base names', () => {
  const unknown = getStyleExtensions(
    syntheticStyle([{ ...declared[0], component: 'not-a-component' }]),
  );
  assertEquals(extensionCatalogViolations(canonical, unknown), [
    'not-a-component/x-dense-rows: unknown or unshipped component',
  ]);
  const partName = { ...buttonContract, parts: [...buttonContract.parts, { name: 'x-badge' }] };
  assertEquals(
    extensionCatalogViolations(
      [partName, ...canonical.filter((c) => c.name !== 'button')],
      synthetic,
    ),
    ['button/x-badge: collides with a base name'],
  );
});

Deno.test('declared additions render only for their declaring synthetic provider', () => {
  const additions = [
    enabled(buttonHtml, 'data-x-dense-rows="true"'),
    enabled(buttonHtml, 'data-x-tone="loud"'),
    enabled(buttonHtml, 'data-x-weight="2"'),
    withPart(buttonHtml, 'x-badge'),
    withPart(buttonHtml, 'x-html-art'),
  ];
  // Default output keeps structural additions empty and passes under both providers.
  for (const extensions of [synthetic, utility.extensions]) {
    assertEquals(renderViolations(buttonContract, buttonFixture, buttonHtml, true, extensions), []);
  }
  for (const html of additions) {
    assertEquals(renderViolations(buttonContract, buttonFixture, html, true, synthetic), [], html);
    assert(
      renderViolations(buttonContract, buttonFixture, html, true, utility.extensions).length > 0,
    );
  }
  // Legacy, non-strict scopes enforce the same data-x-* ownership.
  assert(
    renderViolations(buttonContract, buttonFixture, additions[0], false, utility.extensions)
      .some((error) => error.includes('undeclared attribute data-x-dense-rows')),
  );
  // A declaration on another component does not enable this one.
  const elsewhere = synthetic.map((extension) => ({ ...extension, component: 'badge' }));
  assert(renderViolations(buttonContract, buttonFixture, additions[0], true, elsewhere).length > 0);
});

Deno.test('undeclared additions and base mutations disguised as extensions fail', () => {
  const failures = [
    enabled(buttonHtml, 'data-x-unregistered="true"'),
    enabled(buttonHtml, 'data-surprise="true"'),
    enabled(buttonHtml, 'data-x-dense-rows="maybe"'),
    enabled(buttonHtml, 'data-x-weight="heavy"'),
    withPart(buttonHtml, 'x-unknown'),
    buttonHtml.replace('data-variant="primary"', 'data-variant="x-dense-rows"'),
    buttonHtml.replace('data-part="label"', 'data-part="x-badge"'),
  ];
  for (const html of failures) {
    assert(renderViolations(buttonContract, buttonFixture, html, true, synthetic).length > 0, html);
  }
});

function mutate(
  edit: (contract: ComponentContract) => ComponentContract,
): readonly ComponentContract[] {
  return canonical.map((contract) => contract.name === 'button' ? edit(contract) : contract);
}

Deno.test('each base prop, part, variant and keyboard mutant fails provider validation', () => {
  const [firstProp] = Object.keys(buttonContract.props);
  const variantName =
    Object.entries(buttonContract.props).find(([, prop]) => prop.kind === 'enum')![0];
  const variant = buttonContract.props[variantName];
  const mutants: readonly [string, readonly ComponentContract[]][] = [
    [
      `prop ${firstProp}`,
      mutate((c) => ({
        ...c,
        props: Object.fromEntries(Object.entries(c.props).filter(([n]) => n !== firstProp)),
      })),
    ],
    [
      'parts differ',
      mutate((c) => ({
        ...c,
        parts: c.parts.map((p, i) => i === 0 ? { ...p, name: 'renamed' } : p),
      })),
    ],
    [
      `variant ${variantName}`,
      mutate((c) => ({
        ...c,
        props: {
          ...c.props,
          [variantName]: { ...variant, values: [...(variant.values ?? []), 'x-extra'] },
        },
      })),
    ],
    [
      'keyboard differs',
      mutate((c) => ({ ...c, keyboard: [{ key: 'Enter', action: 'Replaced operation' }] })),
    ],
  ];
  for (const [expected, provided] of mutants) {
    const errors = providerContractViolations(canonical, provided);
    assert(errors.some((error) => error.includes(expected)), `${expected}: ${errors.join('; ')}`);
    // Declaring extensions never excuses a base mutation.
    const provider: ContractStyleProvider = {
      ...utility,
      extensions: synthetic,
      contracts: provided,
    };
    assert(providerContractViolations(canonical, provider.contracts).length > 0);
  }
  const attributeVariant = mutate((c) => ({
    ...c,
    attributes: {
      ...c.attributes,
      'data-variant': { ...c.attributes['data-variant']!, values: ['x-only'] },
    },
  }));
  assert(
    providerContractViolations(canonical, attributeVariant).some((e) =>
      e.includes('variant data-variant')
    ),
  );
  assertEquals(
    providerContractViolations(canonical, canonical.filter((c) => c.name !== 'button')),
    ['button: missing contract'],
  );
});
