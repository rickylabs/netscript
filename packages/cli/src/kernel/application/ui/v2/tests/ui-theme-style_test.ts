import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import type { Registry, RegistryItem } from '@netscript/fresh-ui/registry-v2';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { encodeUiPreset } from '../../../../domain/ui/ui-preset.ts';
import type { TokenEnginePort } from '../../../../ports/token-engine-port.ts';
import { readUiConfig, readUiLock } from '../config-lock.ts';
import { installUiRegistry, UiRegistryConflictError } from '../install-registry.ts';
import { applyUiPreset } from '../presets/apply-preset.ts';
import { updateUiRegistry } from '../registry-lifecycle.ts';

const CSS = '/app/assets/ui/button.css';
const TSX = '/app/components/ui/button.tsx';
const SHARED = '.button {\n  color: red;\n}\n';
const OWN = '.button {\n  color: red;\n}\n\n.button { border-radius: 9px; }\n';

/** Two components, a theme that names its style, and one that keeps the shared shapes. */
function registry(buttonCss = SHARED): Registry {
  const component = (name: string, css: string): RegistryItem => ({
    name,
    type: 'registry:component',
    files: [
      {
        path: `${name}.tsx`,
        type: 'registry:component',
        target: `@ui/${name}.tsx`,
        content: `export const ${name} = 1;\n`,
      },
      {
        path: `${name}.css`,
        type: 'registry:file',
        target: `@assets/ui/${name}.css`,
        content: css,
      },
    ],
  });
  const theme = (id: string, style?: string): RegistryItem => ({
    name: `theme-${id}`,
    type: 'registry:theme',
    meta: { preset: { version: 2, id, ...(style ? { style } : {}) } },
  });
  return {
    items: [
      component('button', buttonCss),
      component('card', '.card {}\n'),
      {
        name: 'style-utility',
        type: 'registry:style',
        meta: { components: { button: 'button', card: 'card' } },
      },
      {
        name: 'style-own',
        type: 'registry:style',
        files: [{
          path: 'styles/own/button.css',
          type: 'registry:style',
          content: '\n.button { border-radius: 9px; }\n\n',
        }],
        meta: { components: {}, netscriptStyleSheets: { button: 'styles/own/button.css' } },
      },
      // A theme may write the full name of its style.
      theme('own', '@netscript/fresh-ui/style-own'),
      theme('plain'),
      // A theme code accepts only the names of the built-in themes.
      theme('cupertino', 'style-own'),
      theme('ledger'),
    ],
  };
}

async function app(source = registry()) {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  const tokenEngine = testTokens();
  const deps = {
    fs,
    tokenEngine,
    builtin: () => Promise.resolve({ registry: source, content: {} }),
  };
  const apply = (preset: string, only?: string) =>
    applyUiPreset({ root: '/app', preset, only }, deps);
  return { fs, deps, apply };
}

function testTokens(): TokenEnginePort {
  return {
    defaults: () =>
      Promise.resolve({
        preset: 'plain',
        presets: [
          'plain',
          'own',
          'cupertino',
          'tonal',
          'fluent',
          'liquid',
          'bloom',
          'brutal',
          'tactile',
          'ledger',
        ],
        sources: {},
      }),
    outputFiles: () => Promise.resolve(['tokens.css', 'theme-preset.json']),
    build: ({ preset }) =>
      Promise.resolve({
        preset: preset!,
        files: {
          'tokens.css': `${preset}:tokens.css`,
          'theme-preset.json': JSON.stringify({ id: preset }),
        },
      }),
  };
}

Deno.test('a theme brings its component style, and another theme takes it away again', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button', 'card'] }, deps);
  assertEquals(await fs.readFile(CSS), SHARED);
  assertEquals((await apply('own')).style, 'style-own');
  assertEquals(await fs.readFile(CSS), OWN);
  assertEquals(await fs.readFile('/app/assets/ui/card.css'), '.card {}\n');
  assertEquals((await readUiConfig('/app', fs)).style, 'style-own');
  assertEquals((await readUiLock('/app', fs))!.items['style-own'].files, []);
  assertEquals([...fs.getFiles().keys()].filter((path) => path.endsWith('.css')).sort(), [
    '/app/assets/styles.css',
    '/app/assets/tokens.css',
    '/app/assets/ui/button.css',
    '/app/assets/ui/card.css',
  ]);
  assertEquals((await apply('plain')).style, 'style-utility');
  assertEquals(await fs.readFile(CSS), SHARED);
  assertEquals((await readUiLock('/app', fs))!.items['style-own'], undefined);
});

Deno.test('a theme code brings the component style of its theme', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  assertEquals((await apply('ns2_cupertino')).style, 'style-own');
  assertEquals(await fs.readFile(CSS), OWN);
  assertEquals((await apply('ns2_ledger')).style, 'style-utility');
  assertEquals(await fs.readFile(CSS), SHARED);
});

Deno.test('a component that is added or updated later gets the style of the app', async () => {
  const { fs, deps, apply } = await app();
  await apply('own');
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  assertEquals(await fs.readFile(CSS), OWN);
  const newer = registry('.button {\n  color: blue;\n}\n');
  const next = { ...deps, builtin: () => Promise.resolve({ registry: newer, content: {} }) };
  assertEquals((await updateUiRegistry('/app', [], next)).drifted, []);
  assertEquals(await fs.readFile(CSS), OWN.replace('red', 'blue'));
});

Deno.test('a preset can name another style, and --only leaves the components alone', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  await apply('own', 'theme,font');
  assertEquals(await fs.readFile(CSS), SHARED);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), 'own:tokens.css');
  await apply(encodeUiPreset({ version: 1, theme: 'own', style: 'style-utility' }));
  assertEquals(await fs.readFile(CSS), SHARED);
  await apply(encodeUiPreset({ version: 1, theme: 'plain', style: 'style-own' }));
  assertEquals(await fs.readFile(CSS), OWN);
});

Deno.test('a style from another registry stays when the theme changes', async () => {
  const { fs, apply } = await app();
  await fs.writeFile('/app/components.json', JSON.stringify({ style: '@acme/style' }));
  assertEquals((await apply('own')).style, '@acme/style');
});

Deno.test('an edited file that the style does not change stays, an edited stylesheet stops', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  await fs.writeFile(TSX, 'my button');
  await fs.writeFile(CSS, `${SHARED}.mine {}\n`);
  const before = new Map(fs.getFiles());
  const error = await assertRejects(() => apply('own'), UiRegistryConflictError);
  assertEquals(error.files, ['assets/ui/button.css']);
  assertStringIncludes(error.message, '+.mine {}');
  assertStringIncludes(error.message, '--only theme,font');
  assertEquals(fs.getFiles(), before);
  await fs.writeFile(CSS, SHARED);
  await apply('own');
  assertEquals(await fs.readFile(CSS), OWN);
  assertEquals(await fs.readFile(TSX), 'my button');
  await fs.writeFile(CSS, SHARED);
  await assertRejects(() => apply('plain'), UiRegistryConflictError, 'assets/ui/button.css');
});

Deno.test('an app without an install history changes its style too, or stops with a list', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button', 'card'] }, deps);
  await fs.remove('/app/fresh-ui.lock.json');
  await fs.writeFile(CSS, '.earlier {}\n');
  const before = new Map(fs.getFiles());
  const error = await assertRejects(() => apply('own'), UiRegistryConflictError);
  assertEquals(error.files, ['assets/ui/button.css']);
  assertEquals(fs.getFiles(), before);
  await fs.writeFile(CSS, SHARED);
  await fs.writeFile('/app/components/ui/card.tsx', 'my card');
  await apply('own');
  assertEquals(await fs.readFile(CSS), OWN);
  assertEquals(await fs.readFile('/app/components/ui/card.tsx'), 'my card');
  const lock = (await readUiLock('/app', fs))!;
  assertEquals(Object.keys(lock.items).sort(), ['button', 'card', 'style-own', 'theme-own']);
  assertEquals(
    lock.items.card.files.find(({ target }) => target.endsWith('tsx'))?.content,
    'export const card = 1;\n',
  );
});

Deno.test('a component that the install history does not know changes its style with the others', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  await fs.remove('/app/fresh-ui.lock.json');
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  assertEquals((await readUiLock('/app', fs))!.items.button, undefined);
  await apply('own');
  assertEquals(await fs.readFile(CSS), OWN);
  const { items } = (await readUiLock('/app', fs))!;
  assertEquals(Object.keys(items).sort(), ['button', 'card', 'style-own', 'theme-own']);
});

Deno.test('an update takes a copy without a history along to a style named in components.json', async () => {
  const { fs, deps } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  await fs.remove('/app/fresh-ui.lock.json');
  await installUiRegistry({ root: '/app', names: ['card'] }, deps);
  const config = await readUiConfig('/app', fs);
  await fs.writeFile('/app/components.json', JSON.stringify({ ...config, style: 'style-own' }));
  assertEquals((await updateUiRegistry('/app', [], deps)).drifted, []);
  assertEquals(await fs.readFile(CSS), OWN);
  assertEquals((await readUiLock('/app', fs))!.appliedStyle, 'style-own');
});

Deno.test('the full name of a Fresh UI style counts as that style', async () => {
  const { fs, deps, apply } = await app();
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  await apply('own');
  const config = await readUiConfig('/app', fs);
  const style = '@netscript/fresh-ui/style-own';
  await fs.writeFile('/app/components.json', JSON.stringify({ ...config, style }));
  assertEquals((await apply('plain')).style, 'style-utility');
  assertEquals(await fs.readFile(CSS), SHARED);
});

Deno.test('a style cannot add CSS to a component without a stylesheet', async () => {
  const source = registry();
  const items = source.items.map((item) =>
    item.name === 'button' ? { ...item, files: item.files!.slice(0, 1) } : item
  );
  const { deps, apply } = await app({ ...source, items });
  await apply('own');
  await assertRejects(
    () => installUiRegistry({ root: '/app', names: ['button'] }, deps),
    Error,
    'needs exactly one stylesheet in: button',
  );
});

Deno.test('the built-in styles add their rules to the installed files and switch back cleanly', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  const install = (...names: string[]) => installUiRegistry({ root: '/app', names }, { fs });
  const apply = (preset: string) =>
    applyUiPreset({ root: '/app', preset }, { fs, tokenEngine: testTokens() });
  const path = '/app/assets/layouts.css';
  await install('sidebar-shell', 'responsive-table', 'button');
  const layouts = await fs.readFile(path);
  const table = await fs.readFile('/app/assets/ui/responsive-table.css');
  const button = await fs.readFile(CSS);
  for (
    const style of [
      'style-bloom',
      'style-brutal',
      'style-tactile',
      'style-cupertino',
      'style-fluent',
      'style-liquid',
      'style-tonal',
    ]
  ) {
    const preset = style.slice(6);
    assertEquals((await apply('ns2_' + preset)).style, style);
    assertEquals(JSON.parse(await fs.readFile('/app/assets/theme-preset.json')).id, preset);
    assertEquals((await readUiConfig('/app', fs)).style, style);
    assertEquals((await readUiLock('/app', fs))!.items[style].files, []);
    const installed = await fs.readFile(path);
    assertEquals(installed.startsWith(layouts.trimEnd()), true);
    assertEquals(installed.includes('var(--ns-aurora-1)'), style === 'style-cupertino');
    assertEquals(installed.includes('var(--ns-space-24) minmax(0, 1fr)'), style === 'style-tonal');
    assertStringIncludes(
      await fs.readFile('/app/assets/ui/responsive-table.css'),
      "[data-state='selected']",
    );
    const styledButton = await fs.readFile(CSS);
    if (style === 'style-tactile') {
      assertStringIncludes(installed, '--ns-tactile-inset-shade');
      assertStringIncludes(styledButton, '--ns-tactile-convex-start');
    } else if (style === 'style-brutal') {
      assertStringIncludes(installed, '--ns-block-yellow');
      assertStringIncludes(styledButton, '--ns-ink-fg');
    } else if (style === 'style-bloom') {
      assertStringIncludes(installed, '--ns-bloom-line');
      assertStringIncludes(styledButton, '--ns-bloom-peach');
    } else if (style === 'style-fluent') {
      assertStringIncludes(installed, '--ns-fluent-mica-tint');
      assertStringIncludes(styledButton, '--ns-fluent-elevation-accent-bottom');
    } else if (style === 'style-liquid') {
      assertStringIncludes(installed, '--ns-liquid-material-glass-sidebar');
      assertStringIncludes(styledButton, '--ns-liquid-on-accent-rim');
    } else {
      assertEquals(styledButton, button);
    }
  }
  assertEquals((await apply('ledger')).style, 'style-utility');
  assertEquals(await fs.readFile(path), layouts);
  assertEquals(await fs.readFile('/app/assets/ui/responsive-table.css'), table);
});

Deno.test('a standalone field stylesheet follows style changes and protects local edits', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  const install = (name: string) => installUiRegistry({ root: '/app', names: [name] }, { fs });
  const path = '/app/assets/ui/form-control-styles.css';
  await install('form-control-styles');
  const shared = await fs.readFile(path);
  await install('style-fluent');
  const fluent = await fs.readFile(path);
  assertStringIncludes(fluent, '--ns-fluent-control-input-active');
  await install('style-utility');
  assertEquals(await fs.readFile(path), shared);
  await install('style-fluent');
  const edited = fluent + '/* App changes */\n';
  await fs.writeFile(path, edited);
  await assertRejects(() => install('style-utility'), UiRegistryConflictError);
  assertEquals(await fs.readFile(path), edited);
  assertEquals((await readUiConfig('/app', fs)).style, 'style-fluent');
});
