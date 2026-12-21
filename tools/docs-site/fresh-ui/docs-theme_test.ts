import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { buildRegistryCss } from '../../../packages/fresh-ui/css.ts';
import {
  buildTheme,
  parseThemeDocument,
  readThemeJson,
  writeThemeJson,
} from '../../../packages/fresh-ui/theme.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/token-config.ts';
import { checkTokensCssContrast } from '../../../packages/fresh-ui/tokens.ts';
import { DEFAULT_PRESET } from './catalog.ts';
import { readChoice, writeChoice } from './preset.ts';

const root = fromFileUrl(new URL('../../../', import.meta.url));
const themeFile = join(root, 'apps/docs/theme.json');
const components = [
  'sidebar-shell',
  'sidebar-toggle',
  'sheet',
  'dialog',
  'tabs',
  'code-block',
  'command-palette',
  'input',
  'button',
  'card',
  'alert',
  'breadcrumb',
  'kbd',
  'file-tree',
];
const readers = [
  'bg',
  'fg',
  'muted-fg',
  'card',
  'border',
  'border-control',
  'input-border',
  'ring',
  'primary',
  'primary-fg',
  'radius-control',
  'radius-card',
  'radius-input',
  'icon-stroke-width',
  ...Array.from({ length: 8 }, (_, index) => 'chart-' + (index + 1)),
].map((name) => '--ns-' + name);

async function documentTheme() {
  const text = await Deno.readTextFile(themeFile);
  const parsed = parseThemeDocument(JSON.parse(text));
  assertEquals(parsed, readThemeJson(text));
  assertEquals(parsed.theme, DEFAULT_PRESET);
  const choice = await readChoice(new File([text], 'theme.json'), [DEFAULT_PRESET]);
  assert(choice.json && choice.complete);
  const { code } = writeChoice(choice.theme, choice.settings);
  assertEquals(writeThemeJson(buildTheme(code)), text);
  return parsed;
}

async function run(cwd: string, args: string[]) {
  const result = await new Deno.Command(Deno.execPath(), { cwd, args }).output();
  const output = new TextDecoder().decode(result.stdout);
  assert(result.success, output + new TextDecoder().decode(result.stderr));
  return output;
}

async function verifyApp(temp: string) {
  const doc = await documentTheme();
  const cli = (cwd: string, ...args: string[]) =>
    run(cwd, [
      'run',
      '--frozen',
      '--unstable-kv',
      '-A',
      '--config',
      join(root, 'deno.json'),
      join(root, 'packages/cli/bin/netscript.ts'),
      ...args,
    ]);
  await cli(
    root,
    'init',
    'docs-parity',
    '--app-name',
    'docs',
    '--db',
    'none',
    '--no-aspire',
    '--no-git',
    '--ci',
    '--yes',
    '--path',
    temp,
  );
  const workspace = join(temp, 'docs-parity');
  const app = join(workspace, 'apps/docs');
  const configFile = join(workspace, 'deno.json');
  const config = JSON.parse(await Deno.readTextFile(configFile));
  config.workspace = ['apps/*'];
  await Deno.writeTextFile(configFile, JSON.stringify(config));
  await cli(workspace, 'ui:add', 'file-tree', '--app', 'docs');
  await cli(workspace, 'ui:apply', '--app', 'docs', '--preset', themeFile);
  const read = (name: string) => Deno.readTextFile(join(app, name));
  const tokens = await read('assets/tokens.css');
  const report = checkTokensCssContrast(tokens, { preset: doc.theme });
  assertEquals(report.failures, []);
  for (const scheme of ['light', 'dark']) {
    assert(report.results.some((r) => r.scheme === scheme && r.minimum === 4.5));
    assert(report.results.some((r) => r.scheme === scheme && r.minimum === 3));
  }
  const metadata = JSON.parse(await read('assets/theme-preset.json'));
  assertEquals(metadata.id, doc.theme);
  assertEquals(metadata.scheme, doc.settings.scheme);
  assertEquals(Object.keys(metadata.forms).length, 17);
  for (const [name, value] of Object.entries(metadata.forms)) {
    assertEquals(value, Reflect.get(doc.settings, name));
  }
  // Exercise the app's own logo, contents navigation, reading measure and layout unchanged.
  const owned = new Map<string, string>();
  for (
    const name of [
      'components/logo.tsx',
      'components/manifest-article.tsx',
      'components/layout.tsx',
      'assets/docs.css',
      'assets/article.css',
      'assets/code.css',
      'theme.json',
    ]
  ) {
    const content = await Deno.readTextFile(join(root, 'apps/docs', name));
    owned.set(name, content);
    await Deno.writeTextFile(join(app, name), content);
  }
  const custom = '\n.manifest-reader { grid-template-columns: 1fr 16rem; }\n';
  await Deno.writeTextFile(join(app, 'assets/styles.css'), custom, { append: true });
  for (const args of [[], ['--only', 'theme,font']]) {
    await cli(
      root,
      'ui:apply',
      '--project-root',
      app,
      '--preset',
      join(app, 'theme.json'),
      ...args,
    );
    for (const [name, content] of owned) {
      assertEquals(await read(name), content, name);
    }
    assertStringIncludes(await read('assets/styles.css'), custom);
    assertEquals(await read('assets/tokens.css'), tokens);
  }
  console.log(
    report.passed,
    'contrast checks,',
    owned.size,
    'owned files and layout CSS preserved in both runs',
  );
  return { app, metadata, doc };
}

if (!import.meta.main) {
  Deno.test('docs theme survives builder import, public init, wildcard ui:apply and regeneration', async () => {
    const temp = await Deno.makeTempDir();
    try {
      await verifyApp(temp);
    } finally {
      await Deno.remove(temp, { recursive: true });
    }
  });
} else {
  // The browser runner owns this temporary directory and loads the actual copied sources.
  const [temp] = Deno.args;
  const { app, metadata, doc } = await verifyApp(temp);
  const styles = await Deno.readTextFile(join(app, 'assets/styles.css'));
  const full = [];
  for (const [, path] of styles.matchAll(/@import '\.\/(.*?)';/g)) {
    if (path !== 'theme-bridge.css') full.push(await Deno.readTextFile(join(app, 'assets', path)));
  }
  full.push(styles.slice(styles.indexOf('/* netscript:component-forms */')));
  await Deno.writeTextFile(join(temp, 'full.css'), full.join('\n'));
  await Deno.writeTextFile(
    join(temp, 'scoped.css'),
    buildRegistryCss({ theme: doc, components, readers }),
  );
  await Deno.writeTextFile(
    join(temp, 'presets.json'),
    JSON.stringify({ metadata, readers, presets: TOKEN_PRESETS }),
  );
  for (const { id } of TOKEN_PRESETS) {
    await Deno.writeTextFile(
      join(temp, id + '.css'),
      buildRegistryCss({ theme: id, components, readers }),
    );
  }
}
