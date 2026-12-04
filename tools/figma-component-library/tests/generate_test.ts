import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@^1';
import { generateLibrary } from '../src/generate.ts';
import { resolveInventory } from '../src/inventory.ts';
import { expandTokenRole, resolveBindings } from '../src/token-bindings.ts';
import { serializeLibrary, validateLibrary } from '../src/validate-library.ts';
import { defaultLibraryInput } from '../src/default-sources.ts';
import { fixtureCatalog, fixtureCollections, fixtureInput, fixtureRegistry } from './fixture.ts';
import { componentContracts } from '../../../packages/fresh-ui/contracts.ts';
import { collections } from '../../../packages/fresh-ui/src/tokens/assets/figma.generated.ts';

Deno.test('generation preserves exact registry identity, scoped axes, metadata and JSON round trip', () => {
  const source = fixtureInput();
  const before = serializeLibrary(source);
  const result = generateLibrary(source);
  assertEquals(serializeLibrary(source), before);
  const component = result.components[0];
  assertEquals(component.item, 'example-button');
  assertEquals(component.registryItem, 'fixture-button');
  assertEquals(component.source, 'components/fixture-button.tsx');
  assertEquals(component.axes.map((a) => [a.property, a.parts]), [
    ['data-size', ['label']],
    ['data-state', ['root']],
  ]);
  // The planned design-only `sm` never leads; the shipped value is the native default variant.
  assertEquals(component.axes.map((a) => [a.property, a.default]), [
    ['data-size', 'md'],
    ['data-state', 'rest'],
  ]);
  assertEquals(component.variants.map((v) => v.name), [
    'data-size=md, data-state=rest',
    'data-size=md, data-state=disabled',
    'data-size=sm, data-state=rest',
    'data-size=sm, data-state=disabled',
  ]);
  assertEquals(component.contract.attributes['data-size'].plannedValues, ['sm']);
  assertEquals(component.bindings.map((b) => [b.collection, b.variable, b.field]), [
    ['Theme set', 'radius/control', 'itemSpacing'],
    ['Scheme', 'text/fg', 'fills'],
  ]);
  assert(result.coverage.complete);
  assertEquals(result.coverage.unregisteredContracts, [
    { name: 'unregistered-planned', shipped: false },
    { name: 'unregistered-shipped', shipped: true },
  ]);
  assertEquals(result.components.length, 1);
  assertEquals(validateLibrary(JSON.parse(serializeLibrary(result)), source), result);
  assertEquals(serializeLibrary(generateLibrary(source)), serializeLibrary(result));
});

Deno.test('all malformed contracts fail even when selected item is valid', () => {
  const catalog = fixtureCatalog();
  const c = catalog.components[0];
  const cases = [
    { ...catalog, schemaVersion: 9 },
    { ...catalog, components: [c, c] },
    { ...catalog, components: [{ ...c, extra: true }] },
    { ...catalog, components: [{ ...c, parts: [{ name: 'root' }, { name: 'root' }] }] },
    { ...catalog, components: [{ ...c, attributes: { 'data-state': { values: [] } } }] },
    { ...catalog, components: [{ ...c, attributes: { 'data-state': { values: ['x', 'x'] } } }] },
    { ...catalog, components: [{ ...c, attributes: { 'data-state': { values: ['x,y'] } } }] },
    {
      ...catalog,
      components: [{ ...c, attributes: { 'data-state': { values: ['x'], default: 'y' } } }],
    },
    {
      ...catalog,
      components: [{ ...c, attributes: { 'data-state': { values: ['x'], parts: ['lost'] } } }],
    },
    { ...catalog, components: [{ ...c, slots: [{ name: 'label', part: 'lost' }] }] },
    { ...catalog, components: [{ ...c, booleans: ['missing'] }] },
  ];
  const reasons = [
    'schemaVersion',
    'Duplicate contract name',
    'extra',
    'Duplicate example-button part',
    'values',
    'Duplicate values',
    'values',
    'Unknown default',
    'Unknown part',
    'Unknown slot part',
    'Unknown visibility prop',
  ];
  for (const [index, bad] of cases.entries()) {
    assertThrows(() => generateLibrary({ ...fixtureInput(), catalog: bad }), Error, reasons[index]);
  }
  assertThrows(
    () =>
      generateLibrary({
        ...fixtureInput(),
        catalog: { ...catalog, components: [{ ...c, parts: [{ name: 'label' }] }] },
      }),
    Error,
    'Missing root part',
  );
  assertThrows(
    () =>
      generateLibrary({
        ...fixtureInput(),
        catalog: {
          ...catalog,
          components: [{ ...c, attributes: { 'data-state': { values: ['rest', ' rest'] } } }],
        },
      }),
    Error,
    'Untrimmed variant value',
  );
});

Deno.test('inventory rejects missing/unknown/duplicate registry mappings and stale identity aliases', () => {
  const source = fixtureInput();
  const registry = fixtureRegistry();
  const reasons = [
    'Duplicate registry item',
    'Unknown registry mapping',
    'Missing contract',
    'Duplicate source mapping',
  ];
  const badRegistries = [
    { ...registry, items: [...registry.items, registry.items[1]] },
    { ...registry, items: [registry.items[0]] },
    {
      ...registry,
      items: [
        { ...registry.items[0], meta: { components: { unknown: 'fixture-button' } } },
        registry.items[1],
      ],
    },
    {
      ...registry,
      items: [{
        ...registry.items[0],
        meta: { components: { 'example-button': 'fixture-button', other: 'fixture-button' } },
      }, registry.items[1]],
    },
  ];
  for (const [index, registryInput] of badRegistries.entries()) {
    assertThrows(
      () => generateLibrary({ ...source, registry: registryInput }),
      Error,
      reasons[index],
    );
  }
  assertThrows(
    () => generateLibrary({ ...source, aliases: { missing: 'example-button' } }),
    Error,
    'Unknown or stale contract alias',
  );
  assertThrows(
    () => generateLibrary({ ...source, aliases: { 'example-button': 'example-button' } }),
    Error,
    'Stale contract alias',
  );
  assertThrows(
    () => generateLibrary(source, { items: ['unknown'] }),
    Error,
    'Unknown selected item',
  );
  assertThrows(
    () => generateLibrary(source, { items: ['example-button', 'example-button'] }),
    Error,
    'Duplicate selected item',
  );
  assertThrows(() => generateLibrary(source, { items: [] }), Error, 'Empty component selection');
});

Deno.test('source token gaps, unknown aliases and malformed roles never produce a partial bundle', () => {
  const source = fixtureInput();
  assertThrows(
    () => generateLibrary({ ...source, collections: fixtureCollections().slice(0, 1) }),
    Error,
    'Missing token binding',
  );
  const catalog = fixtureCatalog();
  for (
    const [role, reason] of [
      ['radius/unknown', 'Missing token binding'],
      ['chart/5..1', 'Invalid token role range'],
      ['chart/01..03', 'leading zeros'],
      ['radius/control|', 'Malformed token role segment'],
      ['XX:radius/control', 'Malformed token role segment'],
      ['radius/control|control', 'Duplicate token role expansion'],
    ]
  ) {
    assertThrows(
      () =>
        generateLibrary({
          ...source,
          catalog: { ...catalog, components: [{ ...catalog.components[0], tokenRoles: [role] }] },
        }),
      Error,
      reason,
    );
  }
});

Deno.test('missing, duplicate, unknown and modified output components or bindings fail coverage validation', () => {
  const source = fixtureInput();
  const good = generateLibrary(source);
  const component = good.components[0];
  for (
    const bad of [
      { ...good, components: [] },
      { ...good, components: [component, component] },
      { ...good, components: [{ ...component, registryItem: 'unrelated' }] },
      { ...good, components: [{ ...component, bindings: [] }] },
      { ...good, components: [{ ...component, variants: component.variants.slice(1) }] },
      { ...good, components: [{ ...component, axes: [] }] },
      {
        ...good,
        components: [{
          ...component,
          bindings: [{ ...component.bindings[0], variable: 'unknown' }],
        }],
      },
      { ...good, coverage: { ...good.coverage, available: [] } },
      { ...good, extra: true },
    ]
  ) assertThrows(() => validateLibrary(bad, source), Error, 'Library differs');
  assertThrows(
    () => validateLibrary({ ...good, coverage: { ...good.coverage, selected: [] } }, source),
    Error,
    'selected',
  );
});

Deno.test('role grammar resolves numeric ranges, SF namespace and app-shell suffix shorthand exactly', () => {
  assertEquals(expandTokenRole('chart/1..5'), [
    'chart/1',
    'chart/2',
    'chart/3',
    'chart/4',
    'chart/5',
  ]);
  assertEquals(expandTokenRole('space/page/padding-x|y'), [
    'space/page/padding-x',
    'space/page/padding-y',
  ]);
  const shell = componentContracts.components.find((c) => c.name === 'app-shell');
  assert(shell);
  const shellBindings = resolveBindings(shell.tokenRoles, collections);
  assert(
    shellBindings.some((b) => b.collection === 'Density' && b.variable === 'space/page/padding-y'),
  );
  const namespace = resolveBindings(['SF:deco/sparkline'], collections);
  assertEquals(namespace[0].collection, 'Theme set');
});

Deno.test('code-block expands terminal token families using existing exact identities', () => {
  const source = defaultLibraryInput();
  const [code] = generateLibrary(source, { items: ['code-block'] }).components;
  assertEquals(code.variants.length, 4032);
  assertEquals(
    code.bindings.filter((b) => b.role === 'code/syntax/*').map((b) => [
      b.collection,
      b.variable,
    ]),
    [
      ['Scheme', 'code/syntax/comment'],
      ['Scheme', 'code/syntax/function'],
      ['Scheme', 'code/syntax/keyword'],
      ['Scheme', 'code/syntax/number'],
      ['Scheme', 'code/syntax/punctuation'],
      ['Scheme', 'code/syntax/string'],
      ['Scheme', 'code/syntax/type'],
    ],
  );
  assertEquals(
    code.bindings.filter((b) => b.role === 'type/code/*').map((b) => [
      b.collection,
      b.variable,
    ]),
    [['Theme set', 'type/code/line'], ['Theme set', 'type/code/size']],
  );
  assertThrows(
    () => resolveBindings(['type/missing/*'], collections),
    Error,
    'Missing token binding',
  );
  assertThrows(() => expandTokenRole('code/*/comment'), Error, 'Malformed token role segment');
});

Deno.test('current inventory is dynamic; every eligible item generates or exposes the exact source gap', () => {
  const source = defaultLibraryInput();
  const inventory = resolveInventory(source);
  assert(inventory.entries.length > 0);
  const mapped = inventory.entries.map((e) => e.contract.name);
  const deferred = inventory.coverage.unregisteredContracts;
  assertEquals(
    [...mapped, ...deferred.map((c) => c.name)].sort(),
    componentContracts.components.map((c) => c.name).sort(),
  );
  assertEquals(mapped.filter((name) => deferred.some((c) => c.name === name)), []);
  for (const c of deferred) {
    assertEquals(
      c.shipped,
      componentContracts.components.find((s) => s.name === c.name)?.shipped,
    );
  }
  const resolved = inventory.entries.map((entry) => entry.item);
  const unresolved = inventory.coverage.available.filter((item) => !resolved.includes(item));
  assertEquals(unresolved, []);
  const valid: string[] = [];
  for (const entry of inventory.entries) {
    const result = generateLibrary(source, { items: [entry.item] });
    assertEquals(result.components[0].registryItem, entry.sourceItem.name);
    assertEquals(result.components[0].contract.name, entry.contract.name);
    assertEquals(result.coverage.selected, [entry.item]);
    assertEquals(result.coverage.complete, inventory.coverage.available.length === 1);
    valid.push(entry.item);
  }
  const result = generateLibrary(source, { items: valid });
  assertEquals(result.coverage.selected, valid);
  assertEquals(result.coverage.omitted, []);
  assertEquals(result.coverage.complete, true);
  assertEquals(generateLibrary(source), result);
});

Deno.test('token role expansion enforces cumulative budget across sibling ranges and wildcards', () => {
  assertThrows(
    () => expandTokenRole('chart/0..100|101..150'),
    Error,
    'Token role expansion limit',
  );
  assertThrows(
    () => expandTokenRole('a|b/0..100'),
    Error,
    'Token role expansion limit',
  );
  const oversized = {
    collection: 'Scheme',
    modes: ['Light'],
    variables: Array.from({ length: 129 }, (_, index) => ({
      name: `palette/${index}`,
      type: 'FLOAT' as const,
      scopes: ['GAP' as const],
      values: { Light: index },
    })),
  };
  assertThrows(
    () => resolveBindings(['palette/*'], [oversized]),
    Error,
    'Token role expansion limit',
  );
  const splitWildcard = {
    collection: 'Scheme',
    modes: ['Light'],
    variables: [
      ...Array.from({ length: 80 }, (_, index) => ({
        name: `alpha/${index}`,
        type: 'FLOAT' as const,
        scopes: ['GAP' as const],
        values: { Light: index },
      })),
      ...Array.from({ length: 80 }, (_, index) => ({
        name: `beta/${index}`,
        type: 'FLOAT' as const,
        scopes: ['GAP' as const],
        values: { Light: index },
      })),
    ],
  };
  assertThrows(
    () => resolveBindings(['alpha|beta/*'], [splitWildcard]),
    Error,
    'Token role expansion limit',
  );
});

Deno.test('zero-attribute component remains a single identity and large Cartesian products fail', () => {
  const source = fixtureInput();
  const catalog = fixtureCatalog();
  const component = catalog.components[0];
  const reordered = {
    ...catalog,
    components: [{
      ...component,
      attributes: { 'data-state': { values: ['rest', 'disabled'], default: 'disabled' } },
    }],
  };
  assertEquals(
    generateLibrary({ ...source, catalog: reordered }).components[0].variants[0].attributes,
    { 'data-state': 'disabled' },
  );
  const noAxes = { ...catalog, components: [{ ...component, attributes: {} }] };
  assertEquals(generateLibrary({ ...source, catalog: noAxes }).components[0].variants, [{
    name: 'default',
    attributes: {},
  }]);
  const huge = {
    ...catalog,
    components: [{
      ...component,
      attributes: {
        'data-one': { values: Array.from({ length: 65 }, (_, i) => String(i)) },
        'data-two': { values: Array.from({ length: 65 }, (_, i) => String(i)) },
      },
    }],
  };
  assertThrows(() => generateLibrary({ ...source, catalog: huge }), Error, 'variant limit');
});
