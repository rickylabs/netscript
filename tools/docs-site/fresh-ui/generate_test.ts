import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { ICON_SETS } from '@netscript/fresh-ui/primitives';
import { documentedItems, presetChoices, registryItems, tokenResolver } from './generate.ts';
import { assertCatalogFresh } from './check.ts';
import { implementationProps, typeText } from './read-props.ts';
import { formatThemeCode } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  listThemeDocuments,
  themePreviewFragment,
  writeThemeJson,
} from '../../../packages/fresh-ui/theme.ts';
import { readChoice, writeChoice } from './preset.ts';
import { COMPONENT_GROUPS, groupComponents } from './component-groups.ts';
import { referencePages } from './render.ts';
import {
  decodeUiPreset,
  encodeUiPreset,
  uiPresetUrl,
} from '../../../packages/cli/src/kernel/domain/ui/ui-preset.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import {
  type ComponentCatalog,
  type ComponentPage,
  ICON_LIBRARIES,
  presetCatalog,
} from './catalog.ts';

const page: ComponentPage = {
  name: 'new-control',
  symbol: 'NewControl',
  source: 'packages/fresh-ui/registry/components/ui/new-control.tsx',
  description: 'A newly registered control',
  example: '<NewControl />',
  props: [],
  signatures: [],
  cssTokens: [],
};
const catalog: ComponentCatalog = {
  inputHash: 'current',
  componentCssSources: [],
  styleCssSources: {},
  components: [page],
  presets: [{
    id: 'studio-utility',
    code: 'ns2_studio-utility',
    language: 'studio',
    flavor: 'utility',
    density: 'Compact',
  }],
};

Deno.test('new registry items generate pages without a maintained page list', () => {
  const items = documentedItems([{ name: 'new-control', type: 'registry:component' }, {
    name: 'new-block',
    type: 'registry:block',
  }, { name: 'theme', type: 'registry:theme' }]);
  assertEquals(items.map((i) => i.name), ['new-block', 'new-control']);
  const pages = referencePages(catalog);
  for (const page of pages.filter((page) => page.content.includes('data-component-preview'))) {
    assert(page.content.includes('/js/reference.js'), page.url);
  }
  assert(
    pages.some((p) =>
      p.url === '/design-system/components/new-control/' &&
      p.content.includes('netscript ui:add new-control')
    ),
  );
});

Deno.test('generated pages link editing to their real generator source', async () => {
  for (const page of referencePages(catalog)) {
    assertEquals(page.edit_source, '/design-system/components.page.ts');
    const source = new URL('../../../docs/site' + page.edit_source, import.meta.url);
    assert((await Deno.stat(source)).isFile);
  }
});

Deno.test('freshness rejects a changed source digest and a newly added registry item', () => {
  assertCatalogFresh(catalog, ['new-control'], 'current');
  assertThrows(
    () => assertCatalogFresh(catalog, ['new-control'], 'changed'),
    Error,
    'inputs changed',
  );
  assertThrows(
    () => assertCatalogFresh(catalog, ['new-control', 'next-control'], 'current'),
    Error,
    'coverage is stale',
  );
});

Deno.test('builder reads theme codes, links, earlier codes and theme ids, and rejects unshipped choices', async () => {
  const themes = ['studio-utility', 'studio-cloud'];
  for (const id of ICON_LIBRARIES) {
    const theme = 'studio-cloud';
    // The default icon set is implied, so a plain theme has one code.
    const settings = id === 'lucide' ? {} : { icons: id };
    const code = formatThemeCode({ theme, settings });
    // The page shows the part of components.json that the command writes.
    const own = { primary: '#0f7a5a', icons: id };
    const { code: ownCode, config } = writeChoice(theme, own);
    assertEquals(ownCode, formatThemeCode({ theme, settings: own }));
    const record = JSON.parse(`{"style": "style-utility"${config}}`);
    assertEquals(record.settings, { primary: '#0f7a5a' });
    assertEquals(record.iconLibrary ?? 'lucide', id);
    assertEquals(await readChoice(code, themes), { theme, settings, complete: true });
    const earlier = encodeUiPreset({
      version: 1,
      theme,
      style: 'style-utility',
      iconLibrary: id,
    });
    // It names the set, so the builder selects it, also the default one.
    const named = { theme, settings: { icons: id }, complete: false };
    assertEquals(await readChoice(earlier, themes), named);
  }
  const own = { theme: 'studio-utility', settings: { primary: '#0b5fff', icons: 'sharp' } };
  for (const version of ['2', '1'] as const) {
    const link = uiPresetUrl(
      version === '2' ? { version: 2, ...own } : { version: 1, theme: own.theme },
    );
    assertEquals(
      await readChoice(link, themes),
      version === '2'
        ? { ...own, complete: true }
        : { theme: own.theme, settings: {}, complete: false },
    );
  }
  assertEquals(await readChoice('studio-cloud', themes), {
    theme: 'studio-cloud',
    settings: {},
    complete: false,
  });
  for (
    const choice of [
      { version: 1 as const, theme: 'unknown' },
      { version: 1 as const, style: 'style-utility' },
      { version: 1 as const, theme: 'studio-utility', style: 'fake-style' },
      { version: 1 as const, theme: 'studio-utility', font: 'fake-font' },
      { version: 1 as const, theme: 'studio-utility', iconLibrary: 'fake-icons' },
    ]
  ) {
    await assertRejects(() => readChoice(encodeUiPreset(choice), themes), Error);
  }
  for (const input of ['ns1_broken', 'ns2_unknown', 'ns3_x', 'https://example.com/', '']) {
    await assertRejects(() => readChoice(input, themes), Error);
  }
});

Deno.test('the builder opens the catalog, file contents and preview links as complete selections', async () => {
  const themes = TOKEN_PRESETS.map(({ id }) => id);
  for (const doc of listThemeDocuments()) {
    const text = writeThemeJson(doc);
    const fragment = themePreviewFragment(doc);
    for (
      const source of [
        text,
        new File([text], 'theme.json'),
        fragment,
        'https://example.org/create/' + fragment,
      ]
    ) {
      assertEquals(await readChoice(source, themes), {
        theme: doc.theme,
        settings: {},
        complete: true,
        json: true,
      });
    }
  }
  for (
    const source of [
      new File(['studio-cloud'], 'theme.json'),
      new File([' '.repeat(16385)], 'huge.json'),
      '{"version":1,"theme":"glass"}',
      '#theme=%zz',
      '{"version":2,"theme":"glass","settings":{"extra":2}}',
    ]
  ) {
    await assertRejects(() => readChoice(source, themes), Error);
  }
});

Deno.test('every registered theme and flavor is a selectable, renderable builder choice', async () => {
  const registry: {
    items: { type: string; meta?: { preset?: { id?: string; flavor?: string; style?: string } } }[];
  } = JSON.parse(
    await Deno.readTextFile(new URL('../../../packages/fresh-ui/registry.json', import.meta.url)),
  );
  const themes = registry.items.filter((item) => item.type === 'registry:theme')
    .map((item) => item.meta?.preset).filter((preset) => preset?.id);
  const presets = await presetChoices();
  const ids = presets.map((preset) => preset.id);
  // Registry themes, token presets and builder choices are the same set; none can drift.
  assertEquals([...new Set(themes.map((theme) => theme!.id!))].sort(), [...ids].sort());
  assertEquals(TOKEN_PRESETS.map((preset) => preset.id).sort(), [...ids].sort());
  for (const preset of presets) {
    assertEquals(preset.style, themes.find((theme) => theme?.id === preset.id)?.style, preset.id);
    if (!preset.style) continue;
    const legacy = (style: string) => encodeUiPreset({ version: 1, theme: preset.id, style });
    assertEquals((await readChoice(legacy(preset.style), ids)).theme, preset.id);
    await assertRejects(() => readChoice(legacy('style-utility'), ids), Error, 'component style');
  }
  const flavors = themes.filter((theme) => theme!.flavor).map((theme) => theme!.flavor!);
  assert(flavors.length >= 7, 'Studio flavors are registered');
  for (const flavor of flavors) {
    assert(presets.some((preset) => preset.flavor === flavor), `flavor ${flavor} is selectable`);
  }
  for (const preset of presets) {
    // Both schemes resolve to real colors.
    assertEquals(decodeUiPreset(preset.code), { version: 2, theme: preset.id, settings: {} });
    for (const scheme of ['light', 'dark'] as const) {
      const { bg, muted, primary, error } = preset.swatch![scheme];
      for (const color of [bg, muted, primary, error]) {
        assert(color && !color.includes('var('), `${preset.id} ${scheme} ${color}`);
      }
    }
  }
});

Deno.test('the icon sets of the builder are the ones of the Icon seam', () => {
  assertEquals([...ICON_LIBRARIES].sort(), Object.keys(ICON_SETS).sort());
});

Deno.test('token resolution follows aliases and rejects unresolved swatch values', () => {
  const token = tokenResolver({
    a: 'var(--ns-b)',
    b: 'var(--ns-c, 4px)',
    d: '',
    e: '1px var(--ns-a)',
  });
  assertEquals(token('a'), '4px');
  assertEquals(token('e'), '1px 4px');
  assertThrows(() => token('d'), Error, '--ns-d');
  assertThrows(() => token('missing'), Error, '--ns-missing');
});

Deno.test('native deno doc provides actual optional props and closed union types', async () => {
  const path = new URL(
    '../../../packages/fresh-ui/registry/components/ui/button.tsx',
    import.meta.url,
  );
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', '--private', path.href],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assert(result.success, new TextDecoder().decode(result.stderr));
  const docs = JSON.parse(new TextDecoder().decode(result.stdout));
  const props = implementationProps(docs.nodes[path.href]);
  assert(props.some((p) => p.name === 'children' && !p.optional && p.type === 'Renderable'));
  assert(props.some((p) => p.name === 'variant' && p.optional && p.type === 'ButtonVariant'));
  assert(props.some((p) => p.name === 'href' && !p.optional && p.type === 'string'));
  assertEquals(
    typeText({
      kind: 'union',
      value: [{ kind: 'literal', value: { kind: 'string', string: 'small' } }, {
        kind: 'literal',
        value: { kind: 'string', string: 'large' },
      }],
    }),
    '"small" | "large"',
  );
  const list = { kind: 'array', value: { kind: 'keyword', repr: 'string', value: 'string' } };
  assertEquals(
    typeText({ kind: 'typeOperator', value: { operator: 'readonly', tsType: list } }),
    'readonly string[]',
  );
  assertEquals(
    typeText({ kind: 'array', value: { kind: 'parenthesized', value: list } }),
    '(string[])[]',
  );
});

Deno.test('the browser gets only what the app in the frame needs to show a theme', async () => {
  const { presets } = presetCatalog({ presets: await presetChoices() });
  assertEquals(presets.length, TOKEN_PRESETS.length);
  for (const preset of presets) {
    assertEquals(Object.keys(preset), ['id', 'style', 'language', 'flavor', 'density', 'charts']);
  }
});

Deno.test('raw and gzip builder ceilings fail independently', async () => {
  const { assertPayloadBudget, payloadBytes } = await import('./payload-budgets.ts');
  const bytes = await payloadBytes([new TextEncoder().encode('builder'.repeat(100))]);
  assert(bytes.raw > bytes.gzip);
  assertPayloadBudget('test', bytes, bytes);
  assertThrows(
    () => assertPayloadBudget('test', bytes, { raw: bytes.raw - 1, gzip: bytes.gzip }),
    Error,
    'raw payload',
  );
  assertThrows(
    () => assertPayloadBudget('test', bytes, { raw: bytes.raw, gzip: bytes.gzip - 1 }),
    Error,
    'gzip payload',
  );
});

Deno.test('every documented component stands in exactly one group of the index', async () => {
  const names = documentedItems(await registryItems()).map(({ name }) => name).sort();
  assertEquals(Object.values(COMPONENT_GROUPS).flat().sort(), names);
  const groups = groupComponents([{ name: 'button' }, { name: 'brand-new' }]);
  assertEquals(groups, [
    { title: 'Actions', items: [{ name: 'button' }] },
    { title: 'More', items: [{ name: 'brand-new' }] },
  ]);
});
