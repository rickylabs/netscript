import { dirname, fromFileUrl, join, relative, toFileUrl } from '@std/path';
import { Icon, ICON_SETS } from '@netscript/fresh-ui/primitives';
import { escapeHtml } from '../../../docs/site/_plugins/escape-html.ts';
import { componentContracts } from '../../../packages/fresh-ui/contracts.ts';
import { getStyleSheets, type RegistryItem } from '../../../packages/fresh-ui/registry-v2.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { findCatalogFontByFamily } from '../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import { formatThemeCode } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { componentExample } from './examples.ts';
import {
  type ComponentCatalog,
  type ComponentPage,
  DEFAULT_SCREEN,
  FINISHED_SCREEN,
  ICON_LIBRARIES,
  presetCatalog,
  type PresetChoice,
  presetGroup,
  type PresetShape,
  type PresetSwatch,
  SCREENS,
} from './catalog.ts';
import { implementationProps, record, typeText } from './read-props.ts';

export const ROOT: string = fromFileUrl(new URL('../../../', import.meta.url));
export const OUTPUT: string = join(ROOT, '.llm/tmp/fresh-ui-docs');
const REGISTRY = 'packages/fresh-ui/registry';

export async function registryItems(): Promise<RegistryItem[]> {
  return JSON.parse(await Deno.readTextFile(join(ROOT, 'packages/fresh-ui/registry.json'))).items;
}

export function documentedItems(items: readonly RegistryItem[]): RegistryItem[] {
  return items.filter((item) => ['registry:component', 'registry:block'].includes(item.type))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Hash the entire declared input surface, so a stale build cannot certify changed sources. */
export async function inputHash(): Promise<string> {
  const paths: string[] = [
    'deno.json',
    'docs/site/deno.json',
    'docs/site/design-system/components.page.ts',
    'docs/site/_plugins/escape-html.ts',
    'docs/site/assets/fonts/catalog/names.css',
    'apps/docs/client/theme.ts',
    'apps/docs/components/logo.tsx',
    'packages/fresh-ui/registry.json',
    'packages/fresh-ui/src/tokens/domain/token-presets.ts',
    'packages/fresh-ui/src/registry/style-sheets.ts',
    'packages/cli/src/kernel/domain/ui/ui-preset.ts',
    'packages/mcp/src/domain/docs/doc-retrieval-contract.ts',
  ];
  for (
    const root of [
      REGISTRY,
      'packages/charts/src',
      'packages/fresh-ui/src/contracts',
      'packages/fresh-ui/src/tokens/theme',
      'tools/docs-site/fresh-ui',
      // The theme builder has the look and the motion of the landing page.
      'apps/docs/landing/client',
      'apps/docs/landing/styles',
    ]
  ) {
    for await (const file of sourceFiles(join(ROOT, root))) {
      paths.push(relative(ROOT, file).replaceAll('\\', '/'));
    }
  }
  const content = await Promise.all(
    paths.sort().map(async (path) => `${path}\0${await Deno.readTextFile(join(ROOT, path))}`),
  );
  return new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content.join('\0'))),
  )
    .toHex();
}

async function run(args: string[]): Promise<string> {
  const result = await new Deno.Command(Deno.execPath(), {
    args,
    cwd: ROOT,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const [output, errors] = [result.stdout, result.stderr].map((text) =>
    new TextDecoder().decode(text)
  );
  // The type check prints its errors with its other output.
  if (!result.success) throw new Error(`${errors}\n${output}`);
  return output;
}

function exportName(item: RegistryItem, source: string): string {
  return source.match(/@component\s+(\w+)/)?.[1] ??
    item.name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
}

/** Enumerate build inputs with the platform filesystem API; no new workspace dependency. */
async function* sourceFiles(root: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(root)) {
    const path = join(root, entry.name);
    if (entry.isDirectory) yield* sourceFiles(path);
    else if (entry.isFile) yield path;
  }
}

async function prepareSources(items: readonly RegistryItem[]): Promise<string> {
  for await (const file of sourceFiles(join(ROOT, REGISTRY))) {
    const target = join(OUTPUT, 'source', relative(join(ROOT, REGISTRY), file))
      .replace(/\.template$/, '');
    await Deno.mkdir(dirname(target), { recursive: true });
    await Deno.copyFile(file, target);
  }
  const root = JSON.parse(await Deno.readTextFile(join(ROOT, 'deno.json')));
  const site = JSON.parse(await Deno.readTextFile(join(ROOT, 'docs/site/deno.json')));
  const charts = JSON.parse(await Deno.readTextFile(join(ROOT, 'packages/charts/deno.json')));
  const imports: Record<string, string> = {
    ...root.imports,
    'lume/': site.imports['lume/'],
    ...Object.fromEntries(
      Object.entries(root.catalog).flatMap(([name, version]) => [
        [name, `npm:${name}@${version}`],
        [`${name}/`, `npm:${name}@${version}/`],
      ]),
    ),
    '@preact/signals': root.imports['@preact/signals'] ?? 'npm:@preact/signals@2.12.0',
    zod: `npm:zod@${root.catalog.zod}`,
    // Every chart by the path that an app uses, such as `@netscript/charts/share`.
    ...Object.fromEntries(
      Object.entries<string>(charts.exports).map(([name, path]) => [
        '@netscript/charts' + name.slice(1),
        toFileUrl(join(ROOT, 'packages/charts', path)).href,
      ]),
    ),
    '@netscript/fresh-ui/interactive':
      toFileUrl(join(ROOT, 'packages/fresh-ui/interactive.ts')).href,
    // Deno cannot resolve npm: subpaths through a trailing-slash import-map prefix.
    '@orpc/client/message-port': `npm:@orpc/client@${root.catalog['@orpc/client']}/message-port`,
    '@orpc/client/plugins': `npm:@orpc/client@${root.catalog['@orpc/client']}/plugins`,
    '@netscript/sdk/desktop': toFileUrl(join(ROOT, 'packages/sdk/src/desktop/mod.ts')).href,
    '@netscript/sdk/auto-update': toFileUrl(join(ROOT, 'packages/sdk/src/auto-update/mod.ts')).href,
    // Builder screens import copied components by the same path a scaffolded app uses.
    '@app/components/ui/': toFileUrl(join(OUTPUT, 'source/components/ui')).href + '/',
    '@app/islands/': toFileUrl(join(OUTPUT, 'source/islands')).href + '/',
  };
  for (const item of items) {
    for (const dependency of item.dependencies ?? []) {
      const match = dependency.match(/^npm:((?:@[^/]+\/)?[^@]+)@(.+)$/);
      if (match) imports[match[1]] = dependency;
    }
  }
  // Import-map package keys need explicit subpaths for copied consumer sources.
  for await (
    const file of sourceFiles(join(OUTPUT, 'source'))
  ) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = await Deno.readTextFile(file);
    for (const match of source.matchAll(/from\s+['"]([^.'"][^'"]*)['"]/g)) {
      if (imports[match[1]]) continue;
      const base = Object.keys(imports).filter((key) => match[1].startsWith(`${key}/`))
        .sort((a, b) => b.length - a.length)[0];
      if (base && imports[base].startsWith('npm:')) {
        imports[match[1]] = imports[base] + match[1].slice(base.length);
      }
    }
  }
  const config = join(OUTPUT, 'deno.json');
  await Deno.writeTextFile(
    config,
    JSON.stringify(
      {
        imports,
        catalog: root.catalog,
        lock: false,
        compilerOptions: {
          jsx: 'react-jsx',
          jsxImportSource: 'preact',
          lib: ['dom', 'dom.iterable', 'deno.ns'],
        },
      },
      null,
      2,
    ),
  );
  return config;
}

/** Resolve `var(--ns-*)` references inside one scheme's token values. */
export function tokenResolver(
  values: Readonly<Record<string, string>>,
): (name: string) => string {
  const resolve = (name: string, depth = 0): string => {
    const raw = values[name];
    if (raw === undefined || depth > 16) return '';
    return raw.replace(
      /var\(--ns-([\w-]+)(?:\s*,\s*([^()]*))?\)/g,
      (_, ref: string, fallback?: string) => resolve(ref, depth + 1) || fallback?.trim() || '',
    );
  };
  return (name) => {
    const value = resolve(name).trim();
    if (!value || value.includes('var(')) {
      throw new Error(`Cannot resolve token --ns-${name} for a builder swatch`);
    }
    return value;
  };
}

/** Thumbnail and facet colors, resolved from the shipped manifest for one scheme. */
export function presetSwatch(values: Readonly<Record<string, string>>): PresetSwatch {
  const token = tokenResolver(values);
  return {
    bg: token('bg'),
    surface: token('surface'),
    active: token('nav-active'),
    cards: [1, 2, 3].map((card) => token(`kpi-bg-${card}`)),
    line: token('kpi-border'),
    fg: token('fg'),
    muted: token('muted-fg'),
    border: token('border'),
    primary: token('primary'),
    primaryFg: token('primary-fg'),
    accent: token('accent'),
    error: token('destructive'),
    chart: [1, 2, 3, 4, 5].map((step) => token(`chart-${step}`)),
  };
}

/** Form of the figure cards for a thumbnail, from the roles that `StatsGrid` reads. */
export function presetShape(values: Readonly<Record<string, string>>): PresetShape {
  const token = tokenResolver(values);
  const blur = token('shadow-blur');
  return {
    radius: token('radius-card'),
    gap: token('kpi-gap'),
    border: ['top', 'right', 'bottom', 'left'].map((side) => token(`kpi-border-${side}`)),
    start: token('kpi-first-left'),
    ...(parseFloat(blur) === 0 && parseFloat(token('shadow-x')) > 0
      ? { offset: token('shadow-color') }
      : {}),
  };
}

/** First family of a CSS font stack, without quotes. */
export function fontFamily(stack: string): string {
  return stack.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
}

/** The catalog id of the first family of a font stack. */
function fontId(stack: string): string {
  const family = fontFamily(stack);
  const font = findCatalogFontByFamily(family);
  if (!font) throw new Error(`No font "${family}" in the catalog`);
  return font.id;
}

/** Glyphs that differ visibly between the built-in icon sets. */
const ICON_SAMPLES = ['bell', 'settings', 'file-text', 'download'] as const;

/** Serialize a hook-free `Icon` primitive VNode without inline npm renderer imports. */
export function renderSvgNode(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return escapeHtml(String(node));
  if (Array.isArray(node)) return node.map(renderSvgNode).join('');
  if (!record(node) || typeof node.type !== 'string') {
    throw new Error('Expected intrinsic SVG element from Icon primitive');
  }
  const props = record(node.props) ? node.props : {};
  const attrs = Object.entries(props)
    .filter(([key, value]) =>
      key !== 'children' && key !== 'key' && value != null && value !== false
    )
    .map(([key, value]) => `${key}="${escapeHtml(String(value))}"`)
    .join(' ');
  const children = renderSvgNode(props.children);
  return `<${node.type}${attrs ? ' ' + attrs : ''}>${children}</${node.type}>`;
}

/** Static icon picker samples, rendered through the same `Icon` primitive as the preview. */
export function iconSamples(): Record<string, string[]> {
  return Object.fromEntries(ICON_LIBRARIES.map(({ id }) => [
    id,
    ICON_SAMPLES.map((name) => renderSvgNode(Icon({ name, size: 18, iconSet: ICON_SETS[id] }))),
  ]));
}

/** The earlier default shares the Studio theme mode, so it carries an explicit name. */
const PRESET_LABELS: Readonly<Record<string, string>> = { 'ns-one': 'NS One' };

/**
 * Builder choices for every shipped token preset, with resolved thumbnail colors.
 *
 * @param closest Finds the settings that come closest to a theme. The generator passes it in, because
 * it needs Color.js and the rights that Color.js asks for.
 */
export async function presetChoices(
  closest?:
    & Pick<typeof import('./surface-samples.ts'), 'closestSurfaces' | 'paletteSamples'>
    & Pick<typeof import('./shape-samples.ts'), 'closestShape'>,
): Promise<PresetChoice[]> {
  const manifest = JSON.parse(await Deno.readTextFile(join(ROOT, REGISTRY, 'theme/tokens.json')));
  return TOKEN_PRESETS.map((preset) => {
    const schemes = manifest.presets[preset.id].schemes;
    const token = tokenResolver(schemes.light);
    const dark = tokenResolver(schemes.dark);
    return {
      id: preset.id,
      style: preset.style,
      code: formatThemeCode({ theme: preset.id, settings: {} }),
      language: preset.language,
      flavor: preset.flavor,
      accent: preset.accentMode,
      density: preset.density,
      sourceDensity: preset.sourceDensity,
      charts: preset.charts,
      values: schemes.light,
      label: PRESET_LABELS[preset.id] ??
        (preset.language === 'studio' ? `Studio ${preset.flavorMode}` : preset.themeMode),
      group: presetGroup(preset.id, preset.language),
      surfaces: closest?.closestSurfaces({ light: token, dark }),
      radius: token('radius-control'),
      shapeSettings: closest?.closestShape(token),
      fonts: {
        body: fontId(token('font-sans')),
        heading: fontId(token('font-heading')),
        'label-font': fontId(token('font-label')),
        'number-font': fontId(token('font-number')),
      },
      swatch: {
        light: { ...presetSwatch(schemes.light), ...closest?.paletteSamples(token, 'light') },
        dark: { ...presetSwatch(schemes.dark), ...closest?.paletteSamples(dark, 'dark') },
      },
      shape: presetShape(schemes.light),
    };
  });
}

/** Build-only source preparation preserves relative registry imports and removes template suffixes. */
export async function generate(): Promise<ComponentCatalog> {
  const items = await registryItems();
  await Deno.mkdir(OUTPUT, { recursive: true });
  const config = await prepareSources(items);
  const entries = await Promise.all(
    documentedItems(items).map(async (item) => {
      const path = item.files?.find((file) => /\.tsx(?:\.template)?$/.test(file.path))?.path;
      if (!path) throw new Error(`No component source for registry item ${item.name}`);
      const source = await Deno.readTextFile(join(ROOT, path));
      return {
        item,
        path,
        source,
        symbol: exportName(item, source),
        prepared: join(OUTPUT, 'source', path.slice(REGISTRY.length + 1)).replace(
          /\.template$/,
          '',
        ),
      };
    }),
  );
  const docs = JSON.parse(
    await run([
      'doc',
      '--config',
      config,
      '--import-map',
      config,
      '--json',
      '--private',
      ...entries.map((e) => e.prepared),
    ]),
  );
  const components: ComponentPage[] = [];
  const imports: string[] = [];
  for (const entry of entries) {
    const { item, path, source, symbol, prepared } = entry;
    const node = docs.nodes[toFileUrl(prepared).href];
    const props = implementationProps(node);
    const signatures: string[] = [];
    for (const raw of node.symbols) {
      if (!record(raw) || !Array.isArray(raw.declarations)) continue;
      if (typeof raw.name !== 'string') continue;
      for (const declaration of raw.declarations.filter(record)) {
        if (!record(declaration.def)) continue;
        if (/Props$/.test(raw.name) && Array.isArray(declaration.def.extends)) {
          signatures.push(
            `${raw.name} extends ${declaration.def.extends.map(typeText).join(', ')}`,
          );
        } else if (
          declaration.declarationKind === 'export' && declaration.kind === 'typeAlias' &&
          !/Props$/.test(raw.name)
        ) {
          signatures.push(`type ${raw.name} = ${typeText(declaration.def.tsType)}`);
        }
      }
    }
    const css = (await Promise.all(
      (item.files ?? []).filter((f) => f.path.endsWith('.css'))
        .map((f) => Deno.readTextFile(join(ROOT, f.path))),
    )).join('\n');
    imports.push(
      source.includes(`export default function ${symbol}`)
        ? `import ${symbol} from ${JSON.stringify(toFileUrl(prepared).href)};`
        : `import { ${symbol} } from ${JSON.stringify(toFileUrl(prepared).href)};`,
    );
    const target = item.files?.find((file) => file.path === path)?.target ?? '';
    const importPath = target.replace('@ui/', '@app/components/ui/').replace(
      '@islands/',
      '@app/islands/ui/',
    );
    const isDefault = source.includes(`export default function ${symbol}`);
    components.push({
      name: item.name,
      symbol,
      source: path,
      description: item.description ??
        source.match(/@description\s+([^*]+)/)?.[1].replace(/\s+/g, ' ').trim() ?? symbol,
      importStatement: `import ${isDefault ? symbol : `{ ${symbol} }`} from '${importPath}';`,
      example: componentExample(item.name, symbol, props).replaceAll('{{', '{ {').replaceAll(
        '}}',
        '} }',
      ),
      props,
      signatures,
      contract: componentContracts.components.find((contract) => contract.name === item.name),
      cssTokens: [...new Set([...css.matchAll(/var\((--ns-[\w-]+)/g)].map((m) => m[1]))].sort(),
    });
  }
  // Only the chosen style contributes these files. The CLI appends each to its component.
  const styleCssSources: Record<string, string[]> = {};
  for (const item of items) {
    const sheets = Object.values(getStyleSheets(item));
    if (sheets.length) styleCssSources[item.name] = sheets.sort();
  }
  for (const { id, style } of TOKEN_PRESETS) {
    if (style && !styleCssSources[style]) throw new Error(`Missing style for ${id}: ${style}`);
  }
  const optional = new Set(Object.values(styleCssSources).flat());
  const cssPaths = new Set(items.flatMap((item) =>
    (item.files ?? [])
      .filter(({ path }) =>
        path.endsWith('.css') && !path.includes('/theme/') && !optional.has(path)
      )
      .map((file) => file.path)
  ));
  // The check of a finished build imports this file without the rights that Color.js asks for.
  const { closestSurfaces, paletteSamples, surfaceSamples } = await import('./surface-samples.ts');
  const { closestShape, shapeSamples } = await import('./shape-samples.ts');
  // Keep the checker out of the first browser requests. Measure the same stylesheet that
  // the full report reads when the reader opens it.
  const { checkTokensCssContrast, assertTokensCssContrast } = await import(
    '../../../packages/fresh-ui/src/tokens/theme/css-contrast.ts'
  );
  const presets = [];
  for (const preset of await presetChoices({ closestSurfaces, closestShape, paletteSamples })) {
    const css = await Deno.readTextFile(join(ROOT, REGISTRY, 'theme/presets', preset.id + '.css'));
    const report = checkTokensCssContrast(css, { preset: preset.id });
    assertTokensCssContrast(report);
    presets.push({ ...preset, checkedPairs: report.results.length });
  }
  const catalog = {
    inputHash: await inputHash(),
    componentCssSources: [...cssPaths].sort(),
    styleCssSources,
    components,
    presets,
    icons: iconSamples(),
    surfaces: surfaceSamples(),
    shapes: shapeSamples(),
  };
  await Deno.writeTextFile(join(OUTPUT, 'catalog.json'), JSON.stringify(catalog));
  await Deno.writeTextFile(join(OUTPUT, 'presets.json'), JSON.stringify(presetCatalog(catalog)));
  const examplesDir = join(OUTPUT, 'examples');
  await Deno.mkdir(examplesDir, { recursive: true });
  for (const page of components) {
    const usedImports = components.flatMap((candidate, index) =>
      new RegExp(`<${candidate.symbol}(?:[.\\s/>])`).test(page.example) ? [imports[index]] : []
    );
    const needsNotifications = /\bdemo(?:Inbox|Prefs|Push|Source|Item)\b/.test(page.example);
    const notifImports = needsNotifications
      ? `import { useMemo } from 'preact/hooks';
import { createInMemoryInboxDataSource, type InboxNotificationItem, useNotificationInbox, useNotificationPreferences, usePushSubscription } from '@netscript/fresh-ui/interactive';\n`
      : '';
    const notifSetup = needsNotifications
      ? `    const demoItem = useMemo((): InboxNotificationItem => ({ id: 'notif-1', kind: 'review.requested', category: 'reviews', severity: 'warning', title: 'Review requested on PR #2896', body: 'Notifications RFC 0020 is ready for sign-off.', createdAt: '2026-12-14T08:00:00Z', readAt: null, seenAt: null, archivedAt: null, snoozedUntil: null, actions: [{ id: 'approve', label: 'Approve', style: 'primary', state: 'idle' }] }), []);
    const demoSource = useMemo(() => createInMemoryInboxDataSource({ items: [demoItem], preferences: { schemaVersion: 1, version: 1, globalMuted: false, channels: { in_app: true, push: true }, categories: { reviews: { in_app: true, push: true }, billing: { in_app: true, push: false } }, updatedAt: '2026-12-14T08:00:00Z' } }), [demoItem]);
    const demoInbox = useNotificationInbox({ dataSource: demoSource, initialPage: { items: [demoItem] } });
    const demoPrefs = useNotificationPreferences({ dataSource: demoSource, mode: 'standalone' });
    const demoPush = usePushSubscription({ controller: { state: 'subscribed', devices: [{ bindingId: 'b-1', deviceId: 'dev-1', deviceLabel: 'Chrome on Linux', platform: 'web', isCurrentDevice: true, status: 'active', lastActiveAt: '2026-12-14T08:00:00Z' }], subscribe: () => Promise.resolve('subscribed' as const), revokeBinding: () => Promise.resolve(), disconnectThisBrowser: () => Promise.resolve(), sendTest: () => Promise.resolve({ ok: true, message: 'Test sent' }), refreshDevices: () => Promise.resolve([]) } });
`
      : '';
    await Deno.writeTextFile(
      join(examplesDir, page.name + '.tsx'),
      `${usedImports.join('\n')}
import { useState } from 'preact/hooks';
${notifImports}import type { ComponentChildren } from 'preact';
export const examples: Record<string, () => ComponentChildren> = {
  ${JSON.stringify(page.name)}: () => { const [value, setValue] = useState('standard');
    const [open, setOpen] = useState(false); const [notice, report] = useState('');
${notifSetup}    return <><div class="demo-example">${page.example}</div><p role="status">{notice}</p></>; }
};`,
    );
  }
  // Component references load their own example; the builder loads only Acme screens, so
  // the component loader table stays out of the builder's initial requests.
  await Deno.writeTextFile(
    join(OUTPUT, 'components.ts'),
    `export const loaders = {\n${
      components.map((page) =>
        `${JSON.stringify(page.name)}: () => import('./examples/${page.name}.tsx')`
      ).join(',\n')
    }\n};\n`,
  );
  const entry = `import { start } from ${
    JSON.stringify(new URL('./preview.tsx', import.meta.url).href)
  };
const screens = {
${
    SCREENS.map(({ id }) =>
      `${JSON.stringify(id)}: () => import(${
        JSON.stringify(new URL(`./screens/${id}.tsx`, import.meta.url).href)
      })`
    ).join(',\n')
  }
};
const name = new URL(location.href).searchParams.get('component') ?? ${
    JSON.stringify(DEFAULT_SCREEN)
  };
await start(Object.hasOwn(screens, name) ? screens : (await import('./components.ts')).loaders, name);`;
  await Deno.writeTextFile(join(OUTPUT, 'preview.tsx'), entry);
  await run([
    'run',
    '--config',
    config,
    '--import-map',
    config,
    '--allow-env',
    '--allow-read',
    `--allow-write=${OUTPUT}`,
    fromFileUrl(new URL('./finished-screen.tsx', import.meta.url)),
    join(OUTPUT, FINISHED_SCREEN),
  ]);
  await run([
    'run',
    '--config',
    config,
    '--import-map',
    config,
    '--allow-env',
    '--allow-read',
    `--allow-write=${OUTPUT}`,
    fromFileUrl(new URL('./create/render.tsx', import.meta.url)),
    join(OUTPUT, 'catalog.json'),
    join(OUTPUT, 'create'),
  ]);
  await run([
    'run',
    '--allow-read',
    '--allow-write',
    '--allow-run',
    join(ROOT, '.llm/tools/run-deno-check.ts'),
    '--file',
    join(OUTPUT, 'preview.tsx'),
    '--file',
    fromFileUrl(new URL('./preview.tsx', import.meta.url)),
    '--file',
    fromFileUrl(new URL('./finished-screen.tsx', import.meta.url)),
    '--file',
    fromFileUrl(new URL('./create/render.tsx', import.meta.url)),
    '--file',
    fromFileUrl(new URL('./create/client.tsx', import.meta.url)),
    '--deno-arg',
    `--config=${config}`,
    '--deno-arg',
    `--import-map=${config}`,
  ]);
  const pages = [];
  for (const [name, source] of [['create', 'create/client.tsx'], ['reference', 'reference.ts']]) {
    const page = join(OUTPUT, `${name}.ts`);
    await Deno.writeTextFile(
      page,
      `import ${JSON.stringify(new URL(source, import.meta.url).href)};`,
    );
    pages.push(page);
  }
  // A fresh output directory prevents retired chunk files from entering the published inventory.
  const bundleDir = await Deno.makeTempDir({ prefix: 'fresh-ui-docs-' });
  try {
    await run([
      'bundle',
      '--config',
      config,
      '--import-map',
      config,
      '--platform',
      'browser',
      '--minify',
      '--code-splitting',
      '--outdir',
      bundleDir,
      join(OUTPUT, 'preview.tsx'),
      ...pages,
    ]);
    const files: string[] = [];
    await Deno.mkdir(join(OUTPUT, 'js'), { recursive: true });
    for await (const file of sourceFiles(bundleDir)) {
      const name = relative(bundleDir, file).replaceAll('\\', '/');
      if (!name.endsWith('.js')) throw new Error('Unexpected browser bundle: ' + name);
      files.push(name);
      await Deno.mkdir(dirname(join(OUTPUT, 'js', name)), { recursive: true });
      await Deno.copyFile(file, join(OUTPUT, 'js', name));
    }
    await Deno.writeTextFile(join(OUTPUT, 'bundle-files.json'), JSON.stringify(files.sort()));
  } finally {
    await Deno.remove(bundleDir, { recursive: true });
  }
  await Deno.writeTextFile(
    join(OUTPUT, 'components.css'),
    (await Promise.all([...cssPaths].sort().map((path) => Deno.readTextFile(join(ROOT, path)))))
      .join('\n'),
  );
  console.log(
    `Fresh UI docs: generated ${components.length} component pages, ${catalog.presets.length} presets`,
  );
  return catalog;
}

if (import.meta.main) await generate();
