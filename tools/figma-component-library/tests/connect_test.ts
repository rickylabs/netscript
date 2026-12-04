import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@^1';
import { renderViolations } from '../../../packages/fresh-ui/tests/contracts/contract-render.ts';
import { codeConnectFiles, validateReceipt } from '../src/code-connect.ts';
import type { ImportReceipt } from '../src/contract.ts';
import { defaultLibraryInput } from '../src/default-sources.ts';
import { generateLibrary } from '../src/generate.ts';
import { importLibrary } from '../src/native/import-library.ts';
import { fixtureCatalog, fixtureInput } from './fixture.ts';
import { MockFigma } from './mock-figma.ts';

function evaluateTemplate(
  source: string,
  properties: Readonly<Record<string, string>>,
): { example: string; id: string } {
  const execute = new Function(
    'figma',
    source.replace("import figma from 'figma';", '').replace('export default', 'return'),
  );
  return execute({
    selectedInstance: {
      getEnum: (name: string, mapping: Readonly<Record<string, string>>) => {
        const value = properties[name];
        if (!Object.hasOwn(mapping, value)) {
          throw new Error(`Unknown Figma property value: ${name}/${value}`);
        }
        return mapping[value];
      },
    },
    code: (strings: TemplateStringsArray, ...values: readonly unknown[]) =>
      strings.map((s, i) => s + String(values[i] ?? '')).join(''),
  });
}

Deno.test('maintained templates preserve scoped data attributes for every variant and exact source identity', async () => {
  const sources = fixtureInput();
  const bundle = generateLibrary(sources);
  const api = new MockFigma(sources.collections);
  assert(api.fileKey);
  const receipt = await importLibrary(api, bundle, sources, {
    provenance: 'fixture',
    fileKey: api.fileKey,
    signal: new AbortController().signal,
  });
  assertEquals(receipt.fileKeyProvenance, 'host-verified');
  await assertRejects(() => codeConnectFiles(bundle, receipt, sources), Error, 'Fixture receipt');
  const preview = await codeConnectFiles(bundle, receipt, sources, { dryRun: true });
  assert(!Object.keys(preview).some((name) => name.endsWith('.figma.ts')));
  const source = preview['example-button.figma.preview.ts'];
  assert(
    source.startsWith(`// url=https://www.figma.com/design/${api.fileKey}/NetScript?node-id=`),
  );
  assert(source.includes('// source=components/fixture-button.tsx'));
  assert(source.includes('// component=example-button'));
  assert(
    source.includes(
      '// shipped defaults (native default variant): data-size=md, data-state=rest',
    ),
  );
  assert(source.includes('// planned design-only values (not shipped in code): data-size=sm'));
  for (const variant of bundle.components[0].variants) {
    const rendered = evaluateTemplate(source, variant.attributes);
    assert(
      rendered.example.includes(
        `<div data-scope="example-button" data-part="root" data-state="${
          variant.attributes['data-state']
        }">`,
      ),
    );
    assert(
      rendered.example.includes(
        `<div data-scope="example-button" data-part="label" data-size="${
          variant.attributes['data-size']
        }"></div>`,
      ),
    );
    assert(
      rendered.example.includes(
        '<!-- pseudo: data-scope="example-button" data-part="decoration" -->',
      ),
    );
    // A planned design-only selection is rendered with an explicit not-shipped handoff note.
    assertEquals(
      rendered.example.includes(
        '<!-- planned design-only value: data-size="sm" is not shipped; shipped default is "md" -->',
      ),
      variant.attributes['data-size'] === 'sm',
    );
    assertEquals(rendered.id, 'netscript/style-fixture/example-button');
  }
  assertThrows(
    () => evaluateTemplate(source, { 'data-size': 'UNKNOWN', 'data-state': 'rest' }),
    Error,
    'Unknown Figma property',
  );
  // Structurally valid host-reported provenance exercises output formatting, not editor attestation.
  const reported: ImportReceipt = { ...receipt, provenance: 'figma-editor' };
  const files = await codeConnectFiles(bundle, reported, sources);
  assert(files['example-button.figma.ts']);
  assertEquals(JSON.parse(files['figma.config.json']), {
    codeConnect: { include: ['*.figma.ts'], label: 'HTML', language: 'html' },
  });
  const mappings = JSON.parse(files['mappings.json']);
  assertEquals(
    mappings.mappings.map((
      m: { item: string; registryItem: string; source: string },
    ) => [m.item, m.registryItem, m.source]),
    [['example-button', 'fixture-button', 'components/fixture-button.tsx']],
  );
  assertEquals(mappings.mappings[0].defaults, { 'data-size': 'md', 'data-state': 'rest' });
  assertEquals(mappings.mappings[0].plannedDesignValues, { 'data-size': ['sm'] });
});

Deno.test('generated Button Code Connect HTML passes the Fresh UI contract scope, part and axis check with shipped defaults', async () => {
  const sources = defaultLibraryInput();
  const bundle = generateLibrary(sources, { items: ['button'] });
  const button = bundle.components[0];
  assertEquals(button.contract.name, 'button');
  // Shipped defaults lead the native variant order; planned `xs` and `link` never do.
  assertEquals(Object.fromEntries(button.axes.map((axis) => [axis.property, axis.default])), {
    'data-size': 'md',
    'data-state': 'rest',
    'data-variant': 'primary',
  });
  assertEquals(button.variants[0].attributes, {
    'data-size': 'md',
    'data-state': 'rest',
    'data-variant': 'primary',
  });
  const api = new MockFigma(sources.collections);
  assert(api.fileKey);
  const receipt = await importLibrary(api, bundle, sources, {
    provenance: 'fixture',
    fileKey: api.fileKey,
    signal: new AbortController().signal,
  });
  const files = await codeConnectFiles(bundle, receipt, sources, { dryRun: true });
  const source = files['button.figma.preview.ts'];
  assert(
    source.includes(
      '// shipped defaults (native default variant): data-size=md, data-state=rest, data-variant=primary',
    ),
  );
  assert(
    source.includes(
      '// planned design-only values (not shipped in code): data-size=xs, data-variant=link',
    ),
  );
  const fixture = {
    component: 'button',
    scenario: 'code-connect primary/md/rest',
    props: ['variant', 'size'],
    attributes: ['data-variant', 'data-size', 'data-state'],
  };
  const shipped = evaluateTemplate(source, button.variants[0].attributes);
  assertEquals(renderViolations(button.contract, fixture, shipped.example), []);
  assert(!shipped.example.includes('planned design-only'));
  // Negative control: the same markup without the component scope is rejected by the checker.
  const unscoped = shipped.example.replaceAll(' data-scope="button"', '');
  assert(
    renderViolations(button.contract, fixture, unscoped).includes('missing component scope button'),
  );
  const planned = evaluateTemplate(source, {
    'data-size': 'xs',
    'data-state': 'rest',
    'data-variant': 'link',
  });
  assertEquals(renderViolations(button.contract, fixture, planned.example), []);
  assert(
    planned.example.includes(
      '<!-- planned design-only value: data-size="xs" is not shipped; shipped default is "md" -->',
    ),
  );
  assert(
    planned.example.includes(
      '<!-- planned design-only value: data-variant="link" is not shipped; shipped default is "primary" -->',
    ),
  );
  const mappings = JSON.parse(files['mappings.json']);
  assertEquals(mappings.mappings[0].defaults, {
    'data-size': 'md',
    'data-state': 'rest',
    'data-variant': 'primary',
  });
  assertEquals(mappings.mappings[0].plannedDesignValues, {
    'data-size': ['xs'],
    'data-variant': ['link'],
  });
  assert(source.includes('"plannedDesignValues":{"data-size":["xs"],"data-variant":["link"]}'));
});

Deno.test('receipt coverage rejects unverified file keys, stale hashes and missing, unknown, duplicate or mismatched references', async () => {
  const sources = fixtureInput();
  const bundle = generateLibrary(sources);
  const api = new MockFigma(sources.collections);
  assert(api.fileKey);
  const receipt = await importLibrary(api, bundle, sources, {
    provenance: 'fixture',
    fileKey: api.fileKey,
    signal: new AbortController().signal,
  });
  const good: ImportReceipt = { ...receipt, provenance: 'figma-editor' };
  const cases: readonly [unknown, string][] = [
    [{ ...good, fileKeyProvenance: 'operator-entered' }, 'Unverified file key'],
    [{ ...good, bundleHash: '0'.repeat(64) }, 'Stale receipt'],
    [{ ...good, components: [] }, 'components'],
    [{ ...good, components: [...good.components, good.components[0]] }, 'Duplicate receipt'],
    [
      { ...good, components: [{ ...good.components[0], registryItem: 'wrong-item' }] },
      'mismatched receipt item',
    ],
    [
      { ...good, components: [{ ...good.components[0], item: 'unknown-item' }] },
      'mismatched receipt item',
    ],
    [
      { ...good, components: [{ ...good.components[0], nodeId: good.pageId }] },
      'Duplicate receipt',
    ],
    [{ ...good, components: [{ ...good.components[0], nodeId: 'not-a-node' }] }, 'nodeId'],
    [{ ...good, fileKey: 'https://wrong.invalid' }, 'fileKey'],
  ];
  for (const [bad, reason] of cases) {
    await assertRejects(() => validateReceipt(bad, bundle), Error, reason);
  }
  const preview = await codeConnectFiles(
    bundle,
    { ...good, fileKeyProvenance: 'operator-entered' },
    sources,
    { dryRun: true },
  );
  assert(preview['example-button.figma.preview.ts']);
  assert(!preview['example-button.figma.ts']);
});

Deno.test('HTML enum interpolation escapes markup rather than emitting arbitrary attribute text', async () => {
  const base = fixtureInput();
  const catalog = fixtureCatalog();
  const sources = {
    ...base,
    catalog: {
      ...catalog,
      components: catalog.components.map((c, i) =>
        i === 0 ? { ...c, attributes: { 'data-state': { values: ['<quoted " &'] } } } : c
      ),
    },
  };
  const bundle = generateLibrary(sources);
  const api = new MockFigma(sources.collections);
  assert(api.fileKey);
  const receipt = await importLibrary(api, bundle, sources, {
    provenance: 'fixture',
    fileKey: api.fileKey,
    signal: new AbortController().signal,
  });
  const files = await codeConnectFiles(bundle, receipt, sources, { dryRun: true });
  const rendered = evaluateTemplate(
    files['example-button.figma.preview.ts'],
    bundle.components[0].variants[0].attributes,
  );
  assert(rendered.example.includes('data-state="&lt;quoted &quot; &amp;"'));
});
