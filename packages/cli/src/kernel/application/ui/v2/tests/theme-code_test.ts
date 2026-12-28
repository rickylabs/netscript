import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import {
  COMPONENT_FORMS,
  FORM_NAMES,
  TEXT_FONT_IDS,
  THEME_FONT_IDS,
  TOKEN_PRESETS,
} from '@netscript/fresh-ui/token-config';
import { createUiThemeCommand } from '../../../../../public/features/ui/apply/theme-ui-command.ts';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { UiThemeSettingsSchema } from '../../../../domain/ui/ui-config.ts';
import type { TokenEnginePort } from '../../../../ports/token-engine-port.ts';
import { applyBrandTheme } from '../../../tokens/apply-brand-theme.ts';
import { buildAppTokens } from '../../../tokens/build-app-tokens.ts';
import { applyInitPreset } from '../presets/apply-init-preset.ts';
import { applyUiPreset } from '../presets/apply-preset.ts';
import { readAppThemeCode } from '../presets/read-preset.ts';

Deno.test('stored fonts and theme codes accept the same text fonts', () => {
  for (const id of THEME_FONT_IDS) {
    assertEquals(
      UiThemeSettingsSchema.safeParse({ body: id }).success,
      TEXT_FONT_IDS.includes(id),
      id,
    );
    assert(
      UiThemeSettingsSchema.safeParse({ heading: id, 'label-font': id, 'number-font': id }).success,
      id,
    );
  }
});

const names = [
  'tokens.css',
  'tokens.json',
  'fonts.json',
  'theme-preset.json',
  'theme-bridge.css',
];

/** The shipped stylesheets stand for a build. The brand colors come from the real function. */
const tokenEngine: TokenEnginePort = {
  defaults: () =>
    Promise.resolve({
      preset: 'studio-utility',
      presets: TOKEN_PRESETS.map(({ id }) => id),
      sources: {},
    }),
  outputFiles: () => Promise.resolve(names),
  build: async ({ preset }) => ({
    preset: preset!,
    files: {
      ...Object.fromEntries(names.map((name) => [name, '{}'])),
      'tokens.css': await Deno.readTextFile(
        new URL(
          `../../../../../../../fresh-ui/registry/theme/presets/${preset}.css`,
          import.meta.url,
        ),
      ),
      'theme-preset.json': JSON.stringify({ id: preset }),
    },
  }),
};

async function app(theme = 'studio-utility') {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  const deps = { fs, tokenEngine };
  const apply = (preset: string, only?: string) =>
    applyUiPreset({ root: '/app', preset, only }, deps);
  await apply(theme);
  return {
    deps,
    apply,
    read: () => readAppThemeCode('/app', fs),
    css: () => fs.readFile('/app/assets/tokens.css'),
    config: async () => JSON.parse(await fs.readFile('/app/components.json')),
  };
}

Deno.test('a code gives an app the look, and the app gives the same code back', async () => {
  const looks = new Set<string>();
  const { deps, apply, read, css, config } = await app();
  for (
    const code of [
      'ns2_studio-utility',
      'ns2_studio-cloud.primary-0f7a5a',
      'ns2_studio-cloud.primary-0f7a5a.icons-sharp',
      'ns2_studio-utility.primary-c2500a.gray-sand.tint-high.ground-tinted',
      'ns2_studio-cloud.gray-hue-140.tint-low.ground-deep.icons-sharp',
      'ns2_tonal.primary-b3261e.primary-dark-f2b8b5.gray-mauve.ground-paper',
      'ns2_terminal.primary-ff6b00.gray-neutral.ground-soft.icons-minimal',
      'ns2_cupertino.primary-dark-30d158.gray-slate',
      'ns2_ns-one.primary-000000.ground-white',
      'ns2_pixel.primary-ffd400.tint-high.icons-geometric',
      'ns2_studio-ledger.primary-3550c8',
      'ns2_studio-cloud.primary-0f7a5a.sidebar-dark.topbar-brand.scheme-dark.errors-magenta',
      'ns2_studio-cloud.sidebar-page.topbar-light.scheme-light.errors-orange',
      'ns2_studio-cloud.sidebar-dark',
      'ns2_studio-cloud.topbar-page',
      'ns2_studio-cloud.sidebar-brand.topbar-brand',
      'ns2_studio-cloud.scheme-dark',
      'ns2_liquid.gray-mist.ground-tinted',
      'ns2_studio-cloud.body-figtree.heading-newsreader',
      'ns2_studio-cloud.primary-0f7a5a.gray-sand.body-inter.heading-instrument-serif.label-font-space-mono.number-font-geist-mono.icons-sharp',
      'ns2_studio-cloud.primary-0f7a5a.corners-sharp.button-corners-round.density-dense.shadows-block.lines-ink',
      'ns2_studio-utility.corners-large.card-corners-round.field-corners-small.density-airy.shadows-offset.borders-thick.lines-clear.icons-sharp',
    ]
  ) {
    await apply(code);
    assertEquals(await read(), { code, notes: [] });
    const metadata = async () =>
      JSON.parse(await deps.fs.readFile('/app/assets/theme-preset.json'));
    const before = [await css(), await metadata(), (await config()).iconLibrary];
    looks.add(JSON.stringify(before));
    await buildAppTokens({ root: '/app' }, deps);
    const after = [await css(), await metadata(), (await config()).iconLibrary];
    assertEquals(after, before, `A token build keeps ${code}`);
  }
  assertEquals(looks.size, 22, 'Every code produces a distinct look');
});

Deno.test('ui:theme and a code write the same stylesheet, also for surface settings and another color notation', async () => {
  const first = await app('studio-cloud');
  await applyBrandTheme(
    {
      root: '/app',
      primary: 'oklch(55% 0.19 260)',
      'primary-dark': 'rebeccapurple',
      gray: 'sand',
      tint: 'high',
      ground: 'tinted',
    },
    first.deps,
  );
  const { code } = await first.read();
  assertStringIncludes(code, '.gray-sand.tint-high.ground-tinted');
  const second = await app();
  await second.apply(code);
  assertEquals(await second.css(), await first.css());
  assertEquals(await second.read(), { code, notes: [] });
});

Deno.test('init --preset applies a code with all frame settings and leaves plain apps unchanged', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/workspace/apps/demo/deno.json', '{}');
  await fs.createDir('/workspace/apps/demo/routes');
  const code =
    'ns2_studio-cloud.primary-0f7a5a.gray-sand.tint-high.ground-tinted.sidebar-dark.topbar-brand.scheme-dark.errors-magenta.icons-sharp.chart-marks-ticks.chart-time-bars';
  await applyInitPreset(
    { projectRoot: '/workspace', name: 'demo', appName: 'demo', preset: code },
    { fs, tokenEngine },
  );
  assertEquals(await readAppThemeCode('/workspace/apps/demo', fs), { code, notes: [] });
  assertEquals(
    JSON.parse(await fs.readFile('/workspace/apps/demo/assets/theme-preset.json')).scheme,
    'dark',
  );

  // Without the four settings, init --preset writes no scheme field and no brand block.
  const plainFs = new MemoryFileSystemAdapter();
  await plainFs.writeFile('/workspace/apps/plain/deno.json', '{}');
  await plainFs.createDir('/workspace/apps/plain/routes');
  await applyInitPreset(
    { projectRoot: '/workspace', name: 'plain', appName: 'plain', preset: 'ns2_studio-cloud' },
    { fs: plainFs, tokenEngine },
  );
  assertEquals(
    await plainFs.readFile('/workspace/apps/plain/assets/theme-preset.json'),
    JSON.stringify({ id: 'studio-cloud' }),
  );
  assert(
    !(await plainFs.readFile('/workspace/apps/plain/assets/tokens.css')).includes(
      'netscript:brand-theme',
    ),
  );
});

Deno.test('ui:theme keeps the settings of earlier runs until --reset', async () => {
  const { deps, read, css, config } = await app();
  const original = await css();
  const theme = (input: Omit<Parameters<typeof applyBrandTheme>[0], 'root'>) =>
    applyBrandTheme({ root: '/app', ...input }, deps);

  await theme({ primary: '#2563eb', gray: 'sand', tint: 'high', radius: 'soft' });
  const second = await theme({ 'primary-dark': '#93c5fd', ground: 'tinted' });
  assertEquals(second.kept, ['primary', 'gray', 'tint', 'corners']);
  assertEquals((await config()).settings, {
    primary: '#2563eb',
    'primary-dark': '#93c5fd',
    gray: 'sand',
    tint: 'high',
    ground: 'tinted',
    corners: 'large',
  });
  assertStringIncludes(await css(), '--ns-primary: #2563eb;');
  const { code, notes } = await read();
  assertEquals(
    code,
    'ns2_studio-utility.primary-2563eb.primary-dark-93c5fd.gray-sand.tint-high.ground-tinted.corners-large',
  );
  assertEquals(notes, []);

  // Setting tint back to its initial value `medium` omits it from components.json and the code.
  await theme({ tint: 'medium' });
  assertEquals((await config()).settings, {
    primary: '#2563eb',
    'primary-dark': '#93c5fd',
    gray: 'sand',
    ground: 'tinted',
    corners: 'large',
  });
  assertEquals(
    (await read()).code,
    'ns2_studio-utility.primary-2563eb.primary-dark-93c5fd.gray-sand.ground-tinted.corners-large',
  );

  const preview = await theme({ reset: true, dryRun: true });
  assertEquals(preview.settings, {});
  assertStringIncludes(await css(), '--ns-primary: #2563eb;');

  await theme({ reset: true, primary: '#b3261e' });
  assertEquals((await config()).settings, { primary: '#b3261e' });
  await theme({ reset: true });
  assertEquals((await config()).settings, undefined);
  assertEquals(await css(), original);
  assertEquals(await read(), { code: 'ns2_studio-utility', notes: [] });
});

Deno.test('a theme id keeps the settings of the app and a code replaces them', async () => {
  const { deps, apply, read, css } = await app();
  await applyBrandTheme({ root: '/app', primary: '#ffd400', font: 'Inter' }, deps);

  // Yellow needs another link shade on the new theme, so the block is written again.
  const kept = await apply('cupertino');
  assert('warnings' in kept);
  assertEquals(kept.warnings, [
    'Kept the settings of the app: primary, font. `netscript ui:theme --reset` drops them.',
  ]);
  assert((await css()).includes("'Inter'"), 'The font stays');
  assertEquals((await read()).code, 'ns2_cupertino.primary-ffd400');
  const direct = await app('cupertino');
  await applyBrandTheme({ root: '/app', primary: '#ffd400', font: 'Inter' }, direct.deps);
  assertEquals(await css(), await direct.css());

  // A change of the fonts alone leaves the colors.
  const before = await css();
  const font = await apply('ns2_tonal.primary-1d4ed8.icons-sharp', 'font');
  assert('warnings' in font);
  assertEquals(font.warnings, [
    '--only font left out these settings of the code: primary, icons.',
  ]);
  assertEquals(await css(), before);

  const result = await apply('ns2_tonal.primary-1d4ed8');
  assert('warnings' in result);
  assertEquals(result.warnings, [
    'These settings are not in the code, so the app has the values of the theme again: font.',
  ]);
  assertEquals(await read(), { code: 'ns2_tonal.primary-1d4ed8', notes: [] });

  // A code without an icon set has the first one.
  const theme = await apply('ns2_tonal.icons-sharp', 'theme');
  assert('warnings' in theme);
  assertEquals(theme.warnings, [
    'These settings are not in the code, so the app has the values of the theme again: primary.',
    '--only theme left out these settings of the code: icons.',
  ]);
  assertEquals(await read(), { code: 'ns2_tonal', notes: [] });
  await apply('ns2_tonal.icons-sharp');
  const icons = await apply('ns2_bloom');
  assert('warnings' in icons);
  assertEquals(icons.warnings, [
    'These settings are not in the code, so the app has the values of the theme again: icons.',
  ]);
});

Deno.test('a block of an earlier ui:theme without a record is reported and not lost', async () => {
  const { deps, apply, read, css, config } = await app();
  await applyBrandTheme({ root: '/app', primary: '#2563eb' }, deps);
  const { settings: _settings, ...unrecorded } = await config();
  await deps.fs.writeFile('/app/components.json', JSON.stringify(unrecorded));

  const { code, notes } = await read();
  assertEquals(code, 'ns2_studio-utility');
  assertStringIncludes(notes[0], 'brand settings that are not recorded');
  const before = await css();
  await assertRejects(() => apply('tonal'), Error, '--force');
  assertEquals(await css(), before);
  const replaced = await apply('ns2_tonal');
  assert('warnings' in replaced);
  assertEquals(replaced.warnings, [
    'The code replaced the brand settings in assets/tokens.css. They had no record in components.json.',
  ]);

  // ui:theme cannot keep what has no record, so it says that it replaced the block.
  await deps.fs.writeFile('/app/assets/tokens.css', before);
  const next = await applyBrandTheme({ root: '/app', font: 'Inter' }, deps);
  assertEquals([next.replacedUnrecorded, next.kept], [true, []]);
  assertEquals(await applyBrandTheme({ root: '/app', radius: 'soft' }, deps), {
    ...await applyBrandTheme({ root: '/app', radius: 'soft', dryRun: true }, deps),
    dryRun: false,
    changed: true,
    cssChanged: true,
    kept: ['font'],
    replacedUnrecorded: false,
  });
});

Deno.test('chart and icon edits preserve unrecorded CSS and keep the warning on a preset switch', async () => {
  const { deps, apply, read, css, config } = await app();
  await applyBrandTheme({ root: '/app', body: 'figtree' }, deps);
  const { settings: _settings, ...unrecorded } = await config();
  await deps.fs.writeFile('/app/components.json', JSON.stringify(unrecorded));
  const before = await css();
  const preset = '/app/assets/theme-preset.json';
  const fonts = await deps.fs.readFile(preset);
  const update = await applyBrandTheme(
    { root: '/app', icons: 'sharp', chart: ['marks=ticks'] },
    deps,
  );
  assertEquals(update.replacedUnrecorded, false);
  assertEquals(update.cssChanged, false);
  assertEquals(await css(), before);
  assertEquals(await deps.fs.readFile(preset), fonts);
  const { code, notes } = await read();
  assertStringIncludes(code, 'chart-marks-ticks');
  assertStringIncludes(notes[0], 'brand settings that are not recorded');
  await assertRejects(() => apply('tonal'), Error, '--force');
  assertEquals(await css(), before);
  await apply('ns2_tonal.chart-time-bars');
  assertEquals(await read(), { code: 'ns2_tonal.chart-time-bars', notes: [] });
});

Deno.test('editing charts keeps colors, shape and start mode, and vice versa', async () => {
  const { deps, apply, read, css } = await app();
  const code =
    'ns2_studio-cloud.sidebar-dark.topbar-brand.scheme-dark.errors-magenta.corners-large.button-corners-round.density-airy.icons-sharp';
  await apply(code);
  const before = await css();
  const update = await applyBrandTheme({ root: '/app', chart: ['time=bars'] }, deps);
  assertEquals([update.cssChanged, update.presetChanges, update.warnings], [false, [], []]);
  assertEquals(await css(), before);
  assertEquals((await read()).code, code + '.chart-time-bars');
  const path = '/app/lib/theme/settings.ts';
  const runtime = await deps.fs.readFile(path);
  const change = await applyBrandTheme({
    root: '/app',
    scheme: 'light',
    sidebar: 'brand',
    density: 'dense',
  }, deps);
  assertEquals(change.runtimeFile, undefined);
  assertEquals(change.presetChanges, ['density', 'scheme']);
  assertEquals(await deps.fs.readFile(path), runtime);
  assertEquals(
    (await read()).code,
    'ns2_studio-cloud.sidebar-brand.topbar-brand.scheme-light.errors-magenta.corners-large.button-corners-round.density-dense.icons-sharp.chart-time-bars',
  );
});

Deno.test('ui:theme reports font repairs, start mode and runtime edits independently', async () => {
  const { deps } = await app();
  const messages: string[] = [];
  const run = (...args: string[]) =>
    createUiThemeCommand({
      installDependencies: deps,
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (message) => messages.push(message),
    }).parse(args);
  await run('--scheme', 'dark', '--body', 'inter', '--chart', 'time=bars');
  assert(messages.some((line) => line.includes('start mode in assets/theme-preset.json to dark')));
  assert(
    messages.some((line) => line.includes('font stylesheet URLs in assets/theme-preset.json')),
  );
  assert(messages.some((line) => line.includes('lib/theme/settings.ts')));

  const path = '/app/assets/theme-preset.json';
  const { fontImports: _fonts, ...preset } = JSON.parse(await deps.fs.readFile(path));
  await deps.fs.writeFile(path, JSON.stringify(preset));
  await run('--body', 'inter', '--dry-run', '--json');
  const json = JSON.parse(messages.at(-1)!);
  assertEquals([json.cssChanged, json.presetChanged, json.presetChanges, json.runtimeFile], [
    false,
    true,
    ['fontImports'],
    undefined,
  ]);
  messages.length = 0;
  await run('--body', 'inter');
  assert(messages.some((line) => line.includes('font stylesheet URLs')));
  assert(!messages.some((line) => line.includes('start mode')));
  assertEquals(JSON.parse(await deps.fs.readFile(path)).scheme, 'dark');
});

Deno.test('a saved mode never masks an unrecorded block or drops it on a plain preset', async () => {
  const { deps, apply, read, css, config } = await app();
  await apply('ns2_studio-cloud.sidebar-dark.scheme-dark');
  const before = await css();
  const { settings: _settings, ...old } = await config();
  await deps.fs.writeFile('/app/components.json', JSON.stringify(old));
  assertEquals((await read()).code, 'ns2_studio-cloud.scheme-dark');
  assertStringIncludes((await read()).notes[0], 'not recorded');
  await apply('studio-cloud');
  assertEquals(await css(), before);
  const changed = await applyBrandTheme({ root: '/app', scheme: 'light' }, deps);
  assert(changed.warnings.some((warning) => warning.includes('not recorded in components.json')));
  assertEquals(await css(), before);
  assertEquals((await read()).code, 'ns2_studio-cloud.scheme-light');
  assertStringIncludes((await read()).notes[0], 'not recorded');
  await assertRejects(() => apply('studio-utility'), Error, '--force');
  assertEquals(await css(), before);
  const replaced = await apply('ns2_studio-cloud');
  assert('warnings' in replaced);
  assert(replaced.warnings?.some((w) => w.includes('no record')));
  assertEquals(await read(), { code: 'ns2_studio-cloud', notes: [] });
});

Deno.test('a record without a block in the stylesheet does not count and goes away', async () => {
  const { deps, apply, read, config } = await app();
  await deps.fs.writeFile(
    '/app/components.json',
    JSON.stringify({ ...await config(), settings: { primary: '#2563eb' } }),
  );
  await deps.fs.writeFile(
    '/app/assets/tokens.css',
    await deps.fs.readFile('/app/assets/tokens.css') + '\n/* No netscript:brand-theme here. */\n',
  );
  assertEquals(await read(), { code: 'ns2_studio-utility', notes: [] });
  await apply('tonal');
  assertEquals((await config()).settings, undefined);
});

Deno.test('init --preset applies a code with fonts, writes exact fontImports, and keeps theme-preset.json unchanged without a font choice', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/workspace/apps/with-fonts/deno.json', '{}');
  await fs.createDir('/workspace/apps/with-fonts/routes');
  const code = 'ns2_studio-cloud.body-figtree.heading-newsreader.number-font-geist-mono';
  await applyInitPreset(
    { projectRoot: '/workspace', name: 'with-fonts', appName: 'with-fonts', preset: code },
    { fs, tokenEngine },
  );
  assertEquals(await readAppThemeCode('/workspace/apps/with-fonts', fs), { code, notes: [] });
  const presetWithFonts = JSON.parse(
    await fs.readFile('/workspace/apps/with-fonts/assets/theme-preset.json'),
  );
  assertEquals(presetWithFonts.fontImports, [
    'https://fonts.googleapis.com/css2?family=Figtree:wght@300;400;500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@300;400;500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Newsreader:wght@300;400;500;600;700;800&display=swap',
  ]);

  // An app created without own fonts has the exact same theme-preset.json (no fontImports field).
  await fs.writeFile('/workspace/apps/plain/deno.json', '{}');
  await fs.createDir('/workspace/apps/plain/routes');
  await applyInitPreset(
    { projectRoot: '/workspace', name: 'plain', appName: 'plain', preset: 'studio-cloud' },
    { fs, tokenEngine },
  );
  const plainPresetRaw = await fs.readFile('/workspace/apps/plain/assets/theme-preset.json');
  assertEquals(plainPresetRaw, JSON.stringify({ id: 'studio-cloud' }));

  // A code with only colors also leaves theme-preset.json byte-for-byte identical.
  await fs.writeFile('/workspace/apps/color-only/deno.json', '{}');
  await fs.createDir('/workspace/apps/color-only/routes');
  await applyInitPreset(
    {
      projectRoot: '/workspace',
      name: 'color-only',
      appName: 'color-only',
      preset: 'ns2_studio-cloud.primary-0f7a5a',
    },
    { fs, tokenEngine },
  );
  assertEquals(
    await fs.readFile('/workspace/apps/color-only/assets/theme-preset.json'),
    plainPresetRaw,
  );
});

Deno.test('init --preset and ui:apply with shape settings match ui:theme and keep plain apps unchanged', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/workspace/apps/shaped/deno.json', '{}');
  await fs.createDir('/workspace/apps/shaped/routes');
  const code =
    'ns2_studio-cloud.primary-0f7a5a.corners-sharp.button-corners-round.density-airy.shadows-offset.borders-thick.lines-ink';
  await applyInitPreset(
    { projectRoot: '/workspace', name: 'shaped', appName: 'shaped', preset: code },
    { fs, tokenEngine },
  );
  assertEquals(await readAppThemeCode('/workspace/apps/shaped', fs), { code, notes: [] });
  const shapedPreset = JSON.parse(
    await fs.readFile('/workspace/apps/shaped/assets/theme-preset.json'),
  );
  assertEquals(shapedPreset.density, 'airy');

  // Applying the same settings via ui:theme yields the exact same tokens.css.
  const direct = await app('studio-cloud');
  await applyBrandTheme(
    {
      root: '/app',
      primary: '#0f7a5a',
      corners: 'sharp',
      'button-corners': 'round',
      density: 'airy',
      shadows: 'offset',
      borders: 'thick',
      lines: 'ink',
    },
    direct.deps,
  );
  assertEquals(
    await fs.readFile('/workspace/apps/shaped/assets/tokens.css'),
    await direct.css(),
  );
  assertEquals(await direct.read(), { code, notes: [] });

  // An app with a legacy `radius` entry in components.json reads it as `corners`.
  await fs.writeFile(
    '/workspace/apps/shaped/components.json',
    JSON.stringify({
      ...JSON.parse(await fs.readFile('/workspace/apps/shaped/components.json')),
      settings: { primary: '#0f7a5a', radius: 'default' },
    }),
  );
  assertEquals(await readAppThemeCode('/workspace/apps/shaped', fs), {
    code: 'ns2_studio-cloud.primary-0f7a5a.corners-medium',
    notes: [],
  });
});

Deno.test('a code that cannot be read changes nothing', async () => {
  const { deps, apply } = await app();
  const before = new Map(deps.fs.getFiles());
  await assertRejects(() => apply('ns2_studio-cloud.unknown-large'), Error, 'no setting "unknown');
  await assertRejects(
    () => apply('HTTPS://example.com/create/?preset=ns2_studio-cloud.primary-red'),
    Error,
    'is not a value of "primary"',
  );
  assertEquals(deps.fs.getFiles(), before);
});

Deno.test('apply accepts local JSON and fragment links, and rejects invalid edits before writing', async () => {
  const { apply, read, deps } = await app();
  const text = JSON.stringify({
    version: 2,
    theme: 'studio-cloud',
    settings: { primary: '#0f7a5a', icons: 'sharp' },
  });
  await deps.fs.writeFile('/app/theme.json', text);
  for (
    const input of [
      '/app/theme.json',
      'https://example.org/create/#theme=' + encodeURIComponent(text),
    ]
  ) {
    await apply('studio-utility');
    await apply(input);
    assertEquals((await read()).code, 'ns2_studio-cloud.primary-0f7a5a.icons-sharp');
  }
  await deps.fs.writeFile('/app/broken.json', text.replace('sharp', 'invalid'));
  const before = deps.fs.getFiles();
  await assertRejects(() => apply('/app/broken.json'), Error, 'icons');
  assertEquals(deps.fs.getFiles(), before);
});

for (const command of ['init', 'ui:apply']) {
  Deno.test(`${command} keeps the theme base on a first install with component forms`, async () => {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace/apps/demo';
    await fs.writeFile(`${root}/deno.json`, '{}');
    await fs.createDir(`${root}/routes`);
    const deps = { fs, tokenEngine };
    const preset = 'ns2_studio-cloud.buttons-keys';
    if (command === 'init') {
      await applyInitPreset(
        { projectRoot: '/workspace', name: 'demo', appName: 'demo', preset },
        deps,
      );
    } else {
      await applyUiPreset({ root, preset }, deps);
    }
    const styles = () => fs.readFile(`${root}/assets/styles.css`);
    const plain = await app('ns2_studio-cloud');
    const base = await plain.deps.fs.readFile('/app/assets/styles.css');
    for (
      const rule of ["@import 'tailwindcss'", './tokens.css', './theme-bridge.css', '@layer base']
    ) {
      assertStringIncludes(base, rule);
    }
    const first = await styles();
    assert(first.startsWith(base + '/* netscript:component-forms */'));
    assertStringIncludes(first, "[data-form-buttons='keys']");
    await applyUiPreset({ root, preset }, deps);
    assertEquals(await styles(), first);
    await applyUiPreset({ root, preset: 'ns2_studio-cloud' }, deps);
    assertEquals(await styles(), base);
  });
}

Deno.test('component forms round trip through the app without a brand block, and only selected sheets ship', async () => {
  const { deps, apply, read, css, config } = await app();
  const { fs } = deps;
  const styles = '/app/assets/styles.css';
  const preset = '/app/assets/theme-preset.json';
  const original = await css();
  const tail = '.my-button { color: inherit; }\n';
  const initial = await fs.readFile(styles) + tail;
  await fs.writeFile(styles, initial);
  for (let i = 0; i < 8; i++) {
    const forms = Object.fromEntries(
      FORM_NAMES.map((name) => [name, COMPONENT_FORMS[name][i % COMPONENT_FORMS[name].length]]),
    );
    const code = 'ns2_studio-utility.' +
      Object.entries(forms).map(([name, value]) => name + '-' + value).join('.');
    await apply(code);
    assertEquals((await read()).code, code);
    assertEquals((await config()).settings, forms);
    assertEquals(JSON.parse(await fs.readFile(preset)).forms, forms);
    assertEquals(await css(), original);
    const sheet = await fs.readFile(styles);
    assert(sheet.endsWith(tail));
    assertEquals(sheet.match(/@scope /g)?.length, FORM_NAMES.length);
    for (const [name, value] of Object.entries(forms)) {
      assertStringIncludes(sheet, `@scope ([data-form-${name}='${value}'])`);
    }
  }
  const current = (await read()).code;
  await buildAppTokens({ root: '/app' }, deps);
  assertEquals((await read()).code, current);
  await apply('ns2_studio-utility');
  assertEquals(await fs.readFile(styles), initial);
  assertEquals(JSON.parse(await fs.readFile(preset)).forms, undefined);
});
Deno.test('ui:theme merges, previews and clears forms without overwriting local CSS', async () => {
  const { deps, read, apply } = await app();
  const { fs } = deps;
  const styles = '/app/assets/styles.css';
  const original = await fs.readFile(styles);
  const root = '/app';
  const first = await applyBrandTheme({ root, buttons: 'keys', scheme: 'light' }, deps);
  assert(first.formsChanged);
  assert(first.warnings.some((warning) => warning.includes('data-form-')));
  const after = await fs.readFile(styles);
  assertStringIncludes(after, "[data-form-buttons='keys']");
  assertEquals((await applyBrandTheme({ root, buttons: 'keys' }, deps)).changed, false);
  await applyBrandTheme({ root, buttons: 'lip', dryRun: true }, deps);
  assertEquals(await fs.readFile(styles), after);
  assertEquals((await read()).code, 'ns2_studio-utility.scheme-light.buttons-keys');
  await applyBrandTheme({ root, buttons: 'lip', meters: 'ruler', density: 'dense' }, deps);
  assertEquals(
    (await read()).code,
    'ns2_studio-utility.scheme-light.density-dense.buttons-lip.meters-ruler',
  );
  assert(!(await fs.readFile(styles)).includes("[data-form-buttons='keys']"));
  await apply('studio-cloud');
  assertEquals(
    (await read()).code,
    'ns2_studio-cloud.scheme-light.density-dense.buttons-lip.meters-ruler',
  );
  await applyBrandTheme({ root, reset: true }, deps);
  assertEquals((await read()).code, 'ns2_studio-cloud');
  assertEquals(await fs.readFile(styles), original);
  const malformed = original + '/* netscript:component-forms */\n.app {}';
  await fs.writeFile(styles, malformed);
  await assertRejects(
    () => applyBrandTheme({ root, buttons: 'lip', primary: '#aabbcc' }, deps),
    Error,
    'Malformed component form markers',
  );
  assertEquals(await fs.readFile(styles), malformed);
  assertEquals((await read()).code, 'ns2_studio-cloud');
});

Deno.test('a theme code, ui:theme and ui:apply share one runtime module and one record', async () => {
  const { deps, apply, read, config, css } = await app();
  const { fs } = deps;
  const runtime = async () => {
    const source = await fs.readFile('/app/lib/theme/settings.ts');
    const { icons, charts } = await import(
      'data:application/typescript,' + encodeURIComponent(source)
    );
    return { icons, charts };
  };
  const defaults = { icons: 'lucide', charts: {} };
  assertEquals(await runtime(), defaults);
  const plain = await css();
  const code =
    'ns2_studio-utility.icons-sharp.chart-marks-ticks.chart-grid-none.chart-time-bars.chart-share-thin';
  await apply(code);
  assertEquals(await css(), plain);
  assertEquals((await read()).code, code);
  assertEquals((await config()).settings['chart-share'], 'thin');
  const custom = {
    icons: 'sharp',
    charts: { marks: 'ticks', grid: 'none', forms: { time: 'bars', share: 'thin' } },
  };
  assertEquals(await runtime(), custom);
  await apply('tonal');
  assertEquals(await runtime(), custom);
  await apply('ns2_bloom.chart-time-line', 'font');
  assertEquals(await runtime(), custom);
  const messages: string[] = [];
  const run = (...args: string[]) =>
    createUiThemeCommand({
      installDependencies: deps,
      resolveUiAppRoot: () => Promise.resolve('/app'),
      print: (message) => messages.push(message),
    }).parse(args);
  await run('--reset', '--dry-run');
  assertEquals(await runtime(), custom);
  await run(
    '--icons',
    'minimal',
    '--chart',
    'axis=inside',
    '--chart',
    'time=line',
    '--chart',
    'readout=flag',
  );
  assert(messages.includes('  icons: minimal'));
  assert(messages.includes('  chart-time: line'));
  assert(!messages.some((message) => message.includes('Updated 0 brand tokens')));
  await run('--icons', 'sharp', '--dry-run', '--json');
  const json = JSON.parse(messages.at(-1)!);
  assertEquals([json.icons, json.settings['chart-time'], json.cssChanged], [
    'sharp',
    'line',
    false,
  ]);
  await run('--primary', '#ad4312');
  assertEquals(await runtime(), {
    icons: 'minimal',
    charts: {
      marks: 'ticks',
      axis: 'inside',
      grid: 'none',
      readout: 'flag',
      forms: { time: 'line', share: 'thin' },
    },
  });
  await run('--reset', '--chart', 'marks=ticks');
  assert(messages.includes('Updated assets/tokens.css to the values of the theme.'));
  assert(!messages.some((message) => message.includes('Updated 0 brand tokens')));
  assertEquals(await runtime(), { icons: 'lucide', charts: { marks: 'ticks' } });
  await run('--reset');
  assertEquals(await runtime(), defaults);
  await apply('ns2_tonal.chart-curve-step.chart-highlight-peak.chart-ranking-table');
  assertEquals((await runtime()).charts, {
    curve: 'step',
    highlight: 'peak',
    forms: { ranking: 'table' },
  });
  await apply('ns2_tonal');
  assertEquals(await runtime(), defaults);
});

Deno.test('invalid chart choices and a collision in the lib alias leave the app untouched', async () => {
  const { deps, config, apply } = await app();
  const { fs } = deps;
  const record = await config();
  await fs.writeFile(
    '/app/components.json',
    JSON.stringify({ ...record, aliases: { ...record.aliases, lib: 'code' } }),
  );
  await fs.writeFile('/app/code/theme/settings.ts', 'export const own = true;');
  const before = new Map(fs.getFiles());
  assert(!UiThemeSettingsSchema.safeParse({ 'chart-time': 'ring' }).success);
  await assertRejects(
    () => applyBrandTheme({ root: '/app', chart: ['time=ring'] }, deps),
    Error,
    'Invalid --chart',
  );
  await assertRejects(() => apply('ns2_tonal.chart-readout-note'), Error, 'code/theme/settings.ts');
  assertEquals(fs.getFiles(), before);
});

Deno.test('chart and component forms keep independent files through edits and reset', async () => {
  const { deps, apply, read, css } = await app();
  const root = '/app';
  const runtime = () => deps.fs.readFile('/app/lib/theme/settings.ts');
  const styles = () => deps.fs.readFile('/app/assets/styles.css');
  const original = [await css(), await runtime(), await styles()];
  const code = 'ns2_studio-utility.icons-sharp.chart-time-bars.buttons-lip';
  await apply(code);
  assertEquals(await read(), { code, notes: [] });
  assertEquals(await css(), original[0]);
  assertStringIncludes(await runtime(), "time: 'bars'");
  const lip = await styles();
  assertStringIncludes(lip, "[data-form-buttons='lip']");

  const chart = await applyBrandTheme({ root, chart: ['time=line'] }, deps);
  assertEquals([chart.cssChanged, chart.presetChanges, chart.formsChanged], [false, [], false]);
  assertEquals(await styles(), lip);
  const line = await runtime();
  assertStringIncludes(line, "time: 'line'");

  const buttons = await applyBrandTheme({ root, buttons: 'keys' }, deps);
  assertEquals(buttons.runtimeFile, undefined);
  assertEquals(buttons.presetChanges, ['forms']);
  assertEquals(await runtime(), line);
  assertStringIncludes(await styles(), "[data-form-buttons='keys']");
  assertEquals((await read()).code, 'ns2_studio-utility.icons-sharp.chart-time-line.buttons-keys');
  assertEquals(await css(), original[0]);

  await applyBrandTheme({ root, reset: true }, deps);
  assertEquals((await read()).code, 'ns2_studio-utility');
  assertEquals([await css(), await runtime(), await styles()], original);
});

Deno.test('the Tactile builder link carries custom controls and charts without Orders defaults', async () => {
  const code =
    'ns2_tactile.primary-315fcf.sidebar-brand.topbar-brand.button-corners-sharp.chart-curve-straight.chart-time-line.badges-dot';
  const { apply, read, css, config, deps: { fs } } = await app('tactile');
  const plain = await css();
  const runtime = () => fs.readFile('/app/lib/theme/settings.ts');
  const styles = () => fs.readFile('/app/assets/styles.css');
  await apply('https://example.org/create/?preset=' + code);
  assertEquals(await read(), { code, notes: [] });
  assertEquals((await config()).style, 'style-tactile');
  assertStringIncludes(await css(), '--ns-radius-control: 0px;');
  assertStringIncludes(await styles(), "[data-form-badges='dot']");
  const chosen = await runtime();
  assertStringIncludes(chosen, "curve: 'straight'");
  assertStringIncludes(chosen, "time: 'line'");

  // A different base keeps the visitor's choices. A complete code replaces them.
  await apply('studio-cloud');
  assertEquals((await read()).code, code.replace('tactile', 'studio-cloud'));
  assertEquals(await runtime(), chosen);
  await apply('ns2_tactile');
  assertEquals(await read(), { code: 'ns2_tactile', notes: [] });
  assertStringIncludes(await runtime(), 'export const charts = {}');
  assert(!(await styles()).includes('data-form-badges'));
  assertEquals(await css(), plain);
});
