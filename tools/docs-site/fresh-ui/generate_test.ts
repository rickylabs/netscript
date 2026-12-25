import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { ICON_SETS } from '@netscript/fresh-ui/primitives';
import {
  documentedItems,
  iconSamples,
  presetChoices,
  registryItems,
  renderSvgNode,
  tokenResolver,
} from './generate.ts';
import { assertBuilderCoverage, assertCatalogFresh } from './check.ts';
import { implementationProps, interfaceText, typeText } from './read-props.ts';
import { exampleModule, typesModule } from './usage.ts';
import {
  formatThemeCode,
  THEME_SETTINGS,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  FONT_CATALOG,
  TEXT_FONT_IDS,
} from '../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import { FONT_PAIRS, FONT_SETTINGS } from './font-choices.ts';
import {
  listThemeDocuments,
  themePreviewFragment,
  writeThemeJson,
} from '../../../packages/fresh-ui/theme.ts';
import { readChoice, writeChoice } from './preset.ts';
import { COMPONENT_GROUPS, groupComponents } from './component-groups.ts';
import { builderPage, SETTING_GROUPS } from './builder-page.ts';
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
  usage: 'export function Example() {\n  return <NewControl />;\n}',
  props: [],
  types: '',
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
    accent: 'Ink',
    density: 'Compact',
    values: {},
  }],
};

Deno.test('new registry items generate pages without a maintained page list', () => {
  const items = documentedItems([{ name: 'new-control', type: 'registry:component' }, {
    name: 'new-block',
    type: 'registry:block',
  }, { name: 'theme', type: 'registry:theme' }]);
  assertEquals(items.map((i) => i.name), ['new-block', 'new-control']);
  const pages = referencePages(catalog);
  const builder = builderPage(catalog).content;
  assert(builder.includes('/js/builder.js'));
  assert(!builder.includes('/js/reference.js'));
  for (const page of pages.filter((page) => page.content.includes('data-component-preview'))) {
    assert(page.content.includes('/js/reference.js'), page.url);
    assert(!page.content.includes('/js/builder.js'), page.url);
  }
  assert(
    pages.some((p) =>
      p.url === '/design-system/components/new-control/' &&
      p.content.includes('netscript ui:add new-control')
    ),
  );
});

Deno.test('generated pages link editing to their real generator source', async () => {
  for (const page of [builderPage(catalog), ...referencePages(catalog)]) {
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
  for (const { id } of ICON_LIBRARIES) {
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
  const catalog: ComponentCatalog = {
    inputHash: 'current',
    componentCssSources: [],
    styleCssSources: {},
    components: [],
    presets,
    icons: iconSamples(),
  };
  const html = builderPage(catalog, { release: '0.0.0' }).content;
  assertBuilderCoverage(catalog, html);
  for (const preset of presets) {
    // Each card carries its own code, and both schemes resolve to real colors.
    const card = html.match(
      new RegExp(`<input type="radio" name="theme" value="${preset.id}"[^>]*>`),
    )?.[0];
    assert(card, `${preset.id} card`);
    assert(card.includes(`data-code="${preset.code}"`), `${preset.id} code`);
    assertEquals(decodeUiPreset(preset.code), { version: 2, theme: preset.id, settings: {} });
    for (const scheme of ['light', 'dark'] as const) {
      const swatch = preset.swatch![scheme];
      for (
        const color of [
          ...[swatch.bg, swatch.fg, swatch.border, swatch.primary, ...swatch.chart],
          ...[swatch.active, swatch.line, ...swatch.cards],
        ]
      ) {
        assert(color && !color.includes('var('), `${preset.id} ${scheme} ${color}`);
      }
    }
    assert(preset.radius && !preset.radius.includes('var('), `${preset.id} control radius`);
    // The thumbnail draws the cards in the form of the theme.
    const { radius, gap, border, start } = preset.shape!;
    assertEquals(border.length, 4, preset.id);
    for (const size of [radius, gap, start, ...border]) {
      assert(/^\d+(\.\d+)?(px)?$/.test(size), `${preset.id} ${size}`);
    }
  }
  assertThrows(
    () => assertBuilderCoverage(catalog, html.replace('value="terminal"', 'value="removed"')),
    Error,
    'missing presets: terminal',
  );
});

Deno.test('the commands create, change and describe an app at the release of the channel', () => {
  const html = builderPage(catalog, { release: '0.0.0' }).content;
  const commands = new Map(
    [...html.matchAll(/data-preset-command="([^"]+)">(.*?)<\/code>/gs)].map(([, kind, text]) => [
      kind,
      text.replace(/<[^>]+>/g, '').replaceAll('&quot;', '"'),
    ]),
  );
  const cli = 'deno run -A --minimum-dependency-age=0 jsr:@netscript/cli@0.0.0 ';
  const create = `${cli}init my-app --from shop --yes --preset ns2_studio-utility`;
  const apply = `${cli}ui:apply --preset ns2_studio-utility`;
  assertEquals([...commands.keys()], ['new', 'existing', 'task', 'agent']);
  assert(html.includes('lib/theme/settings.ts'));
  assert(!html.includes('data-icon-step'));
  assertEquals(commands.get('new'), create);
  assertEquals(commands.get('existing'), apply);
  assertEquals(JSON.parse(commands.get('task')!), { tasks: { theme: apply } });
  // Nobody who opens this page is expected to have the CLI installed, and no agent either.
  assert(commands.get('agent')!.includes(`\n${create}\n`));
});

Deno.test('every setting of a theme code has a row that can go back and stay', () => {
  const html = builderPage(catalog).content;
  for (const { name, values } of THEME_SETTINGS) {
    // A group with one setting shows its choices at once, without a row that opens.
    const alone = Object.values(SETTING_GROUPS).some((group) => group.join() === name);
    for (const part of ['setting', 'back', 'lock', ...(alone ? [] : ['pick', 'current'])]) {
      assertEquals(html.split(`data-${part}="${name}"`).length, 2, `${name} ${part}`);
    }
    for (const value of values ?? []) assert(html.includes(`name="${name}" value="${value}"`));
  }
  assertEquals(
    Object.values(SETTING_GROUPS).flat().sort(),
    THEME_SETTINGS.map(({ name }) => name).sort(),
  );
});

Deno.test('the font rows and pairs offer only fonts accepted by the theme code', async () => {
  const presets = await presetChoices();
  const html = builderPage({ ...catalog, presets }).content;
  const ids = FONT_CATALOG.map(({ id }) => id);
  for (const name of FONT_SETTINGS) {
    const offered = [...html.matchAll(new RegExp(`name="${name}" value="([^"]+)"`, 'g'))];
    const allowed = name === 'body' ? TEXT_FONT_IDS : ids;
    assertEquals(offered.map(([, id]) => id).sort(), allowed, name);
    for (const { id, fonts } of presets) assert(allowed.includes(fonts![name]), `${id} ${name}`);
  }
  for (const pair of FONT_PAIRS) {
    assert(pair.body && TEXT_FONT_IDS.includes(pair.body) && pair.heading, JSON.stringify(pair));
    for (const id of Object.values(pair)) assert(ids.includes(id), id);
  }
  assertEquals(new Set(FONT_PAIRS.map((pair) => JSON.stringify(pair))).size, FONT_PAIRS.length);
});

Deno.test('builder icon sets mirror the Icon seam and render distinct static samples', () => {
  assertEquals(ICON_LIBRARIES.map((set) => set.id).sort(), Object.keys(ICON_SETS).sort());
  const samples = iconSamples();
  for (const { id } of ICON_LIBRARIES) {
    assertEquals(samples[id].length, 4);
    for (const svg of samples[id]) {
      assert(svg.startsWith('<svg') && svg.includes('<path'), id);
      assert(svg.includes('aria-hidden="true"'), id);
      assert(svg.includes(`stroke-linecap="${ICON_SETS[id].strokeLinecap}"`), id);
      assert(svg.includes(`stroke-linejoin="${ICON_SETS[id].strokeLinejoin}"`), id);
      assert(svg.includes('vector-effect="non-scaling-stroke"'), id);
    }
  }
  assert(samples.sharp.join('') !== samples.lucide.join(''));
  assert(samples.minimal.join('') !== samples.lucide.join(''));
  assertEquals(
    renderSvgNode({
      type: 'svg',
      props: {
        width: 18,
        role: undefined,
        disabled: false,
        title: 'A & "B"',
        children: [null, { type: 'path', props: { d: 'M0 0', key: 'k' } }],
      },
    }),
    '<svg width="18" title="A &amp; &quot;B&quot;"><path d="M0 0"></path></svg>',
  );
  assertThrows(
    () => renderSvgNode({ type: () => null, props: {} }),
    Error,
    'Expected intrinsic SVG element',
  );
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
  const module = { kind: 'importType', value: { specifier: './icon.ts', qualifier: 'IconName' } };
  assertEquals(typeText(module), 'IconName');
  assertEquals(typeText({ kind: 'typeQuery', value: 'sizes' }), 'typeof sizes');
  const parent = { kind: 'typeRef', value: { typeName: 'ButtonProps' } };
  const key = { kind: 'literal', value: { kind: 'string', string: 'size' } };
  assertEquals(
    typeText({ kind: 'indexedAccess', value: { objType: parent, indexType: key } }),
    'ButtonProps["size"]',
  );
  assertThrows(() => typeText({ kind: 'mystery', value: {} }), Error, 'the kind mystery');
  assertEquals(
    interfaceText('LinkProps', { typeParams: [{ name: 'T' }], extends: [parent] }),
    'interface LinkProps<T> extends ButtonProps {}',
  );
  const item = { kind: 'typeRef', value: { typeName: 'InboxItem' } };
  assertEquals(
    interfaceText('NotificationInboxProps', {
      typeParams: [{ name: 'T', constraint: item, default: item }],
      extends: [parent],
    }),
    'interface NotificationInboxProps<T extends InboxItem = InboxItem> extends ButtonProps {}',
  );
});

Deno.test('an example declares only the state, data and imports that it uses', () => {
  const button = `import { Button } from '@app/components/ui/button.tsx';`;
  const plain = exampleModule('<Button>Save</Button>', [button]);
  assertEquals(
    plain,
    `${button}\n\nexport function Example() {\nreturn <Button>Save</Button>;\n}\n`,
  );

  const field = exampleModule('<Input value={value} onInput={setValue} />', []);
  assert(field.includes(`import { useState } from 'preact/hooks';`));
  assert(field.includes('const [value, setValue]'));
  for (const absent of ['open', 'notice', 'status']) assert(!field.includes(absent), absent);

  // What a click reports has a place on the page, unless the example shows it itself.
  const reported = exampleModule(`<Button onClick={() => report('Saved')} />`, []);
  assert(reported.includes('<p role="status">{notice}</p>'));
  const shown = exampleModule(`<Toast text={notice} onClose={() => report('')} />`, []);
  assert(shown.includes('const [notice, report]') && !shown.includes('role="status"'));

  // A piece of data brings the data that it is made of, in an order that runs.
  const inbox = exampleModule('<NotificationCenter inbox={demoInbox} />', []);
  const order = ['demoItem', 'demoSource', 'demoInbox'].map((name) =>
    inbox.indexOf(`const ${name} =`)
  );
  assert(order[0] > 0 && order[0] < order[1] && order[1] < order[2], order.join());
  assert(!inbox.includes('demoPush') && !inbox.includes('useState'));
});

Deno.test('only a list of several objects starts on a line of its own', () => {
  assert(exampleModule('<Tabs items={[{ id: 1 }, { id: 2 }]} />', []).includes('[\n{ id: 1 }'));
  assert(exampleModule('<Tabs items={[{ id: 1, name: [2, 3] }]} />', []).includes('[{ id: 1'));
});

Deno.test('the types beside the props stand before the interfaces that use them', () => {
  assertEquals(typesModule([]).trim(), '');
  const text = typesModule(['interface A extends B {}', `type Size = 'small'`]);
  assert(text.startsWith(`type Size = 'small'\n\n// Each interface`), text);
  assert(text.endsWith('\ninterface A extends B {}'), text);
});

Deno.test('browser metadata excludes docs, build-only values and undisplayed tokens', () => {
  const runtime = presetCatalog({
    ...catalog,
    presets: [{
      ...catalog.presets[0],
      label: 'Studio Utility',
      group: 'studio',
      surfaces: { gray: 'neutral', tint: 'medium', ground: 'white' },
      radius: '4px',
      shapeSettings: {
        corners: 'sharp',
        'card-corners': 'sharp',
        'button-corners': 'sharp',
        'field-corners': 'sharp',
        density: 'compact',
        shadows: 'none',
        borders: 'thin',
        lines: 'clear',
      },
      fonts: {
        body: 'host-grotesk',
        heading: 'host-grotesk',
        'label-font': 'host-grotesk',
        'number-font': 'fragment-mono',
      },
      shape: { radius: '0px', gap: '0px', border: ['1px', '0', '0', '0'], start: '0' },
      values: {
        'font-sans': 'system-ui',
        'radius-control': '4px',
        'menu-style': 'solid',
        'unused-token': 'large',
      },
    }],
  });
  assertEquals(Object.keys(runtime), ['presets']);
  for (
    const key of [
      'label',
      'group',
      'surfaces',
      'radius',
      'shapeSettings',
      'fonts',
      'swatch',
      'shape',
    ]
  ) {
    assert(!(key in runtime.presets[0]), key);
  }
  assertEquals(runtime.presets[0].values, {
    'radius-control': '4px',
    'font-sans': 'system-ui',
    'menu-style': 'solid',
  });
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
