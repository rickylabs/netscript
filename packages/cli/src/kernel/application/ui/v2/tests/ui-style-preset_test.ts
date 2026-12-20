import {
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { dirname, join } from '@std/path';
import type { Registry } from '@netscript/fresh-ui/registry-v2';
import { DenoFileSystem } from '../../../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { PathContainmentError } from '../../../../domain/errors/path-containment-error.ts';
import { TOKEN_CONFIG_FILE } from '../../../../domain/tokens/token-config.ts';
import { UiConfigSchema } from '../../../../domain/ui/ui-config.ts';
import { uiContentHash } from '../../../../domain/ui/ui-lock.ts';
import type { TokenEnginePort } from '../../../../ports/token-engine-port.ts';
import { encodeUiPreset } from '../../../../domain/ui/ui-preset.ts';
import { DEFAULT_UI_INIT_ITEMS } from '../../registry.ts';
import { uiTargetPath } from '../copy-files.ts';
import { installUiRegistry, UiRegistryConflictError } from '../install-registry.ts';
import { applyUiPreset } from '../presets/apply-preset.ts';
import { removeUiRegistry, updateUiRegistry } from '../registry-lifecycle.ts';
import { buildAppTokens } from '../../../tokens/build-app-tokens.ts';
import { readUiConfig, readUiLock } from '../config-lock.ts';

Deno.test('Utility selection preserves real component copies and fixture style regenerates stable logical targets', async () => {
  const { freshUiRegistryJson, FRESH_UI_REGISTRY_CONTENT } = await import(
    '@netscript/fresh-ui/registry'
  );
  const fs = new MemoryFileSystemAdapter();
  const utility = freshUiRegistryJson.items.find((item) => item.name === 'style-utility')!;
  const registry: Registry = {
    ...freshUiRegistryJson,
    items: [...freshUiRegistryJson.items, {
      name: 'fixture-style',
      type: 'registry:style',
      meta: {
        components: {
          ...(utility.meta?.components as Record<string, string>),
          button: 'fixture-button',
        },
      },
    }, {
      name: 'fixture-button',
      type: 'registry:component',
      registryDependencies: ['public-types'],
      files: [
        {
          path: 'fixture/button.tsx',
          type: 'registry:component',
          target: '@ui/button.tsx',
          content: 'export const Button = () => "fixture";\n',
        },
        {
          path: 'fixture/button.css',
          type: 'registry:file',
          target: '@assets/ui/button.css',
          content: '.fixture-button {}\n',
        },
      ],
    }],
  };
  const deps = {
    fs,
    builtin: () => Promise.resolve({ registry, content: FRESH_UI_REGISTRY_CONTENT }),
  };
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  const original = await fs.readFile('/app/components/ui/button.tsx');
  await installUiRegistry({ root: '/app', names: ['style-utility'] }, deps);
  assertEquals(await fs.readFile('/app/components/ui/button.tsx'), original);
  await fs.writeFile('/app/components/ui/button.tsx', original + '// edited\n');
  const before = new Map(fs.getFiles());
  const error = await assertRejects(
    () => installUiRegistry({ root: '/app', names: ['fixture-style'], force: true }, deps),
    UiRegistryConflictError,
  );
  assertStringIncludes(error.message, 'components/ui/button.tsx');
  assertStringIncludes(error.message, '+// edited');
  assertEquals(fs.getFiles(), before);
  await fs.writeFile('/app/components/ui/button.tsx', original);
  await installUiRegistry({ root: '/app', names: ['fixture-style'] }, deps);
  assertStringIncludes(await fs.readFile('/app/components/ui/button.tsx'), 'fixture');
  assertEquals((await readUiConfig('/app', fs)).style, 'fixture-style');
  const lock = (await readUiLock('/app', fs))!;
  assertEquals(lock.items.button.source, 'builtin:fixture-button');
  assertEquals(lock.items['fixture-button'], undefined);
  await installUiRegistry({ root: '/app', names: ['button'] }, deps);
  assertStringIncludes(await fs.readFile('/app/components/ui/button.tsx'), 'fixture');
  await updateUiRegistry('/app', [], deps);
  assertEquals((await readUiConfig('/app', fs)).style, 'fixture-style');
  assertStringIncludes(await fs.readFile('/app/components/ui/button.tsx'), 'fixture');
  await installUiRegistry({ root: '/app', names: ['style-utility'] }, deps);
  assertEquals(await fs.readFile('/app/components/ui/button.tsx'), original);
  await installUiRegistry({ root: '/manual', names: ['button', 'style-utility'] }, deps);
  const configured = { ...await readUiConfig('/manual', fs), style: 'fixture-style' };
  await fs.writeFile('/manual/components.json', JSON.stringify(configured));
  await updateUiRegistry('/manual', [], deps);
  assertEquals((await readUiConfig('/manual', fs)).style, 'fixture-style');
  assertStringIncludes(await fs.readFile('/manual/components/ui/button.tsx'), 'fixture');
});

async function presetFixture() {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile('/app/deno.json', '{}');
  await fs.createDir('/app/routes');
  const calls: Parameters<TokenEnginePort['build']>[0][] = [];
  const names = [
    'tokens.css',
    'tokens.json',
    'fonts.json',
    'theme-preset.json',
    'theme-bridge.css',
  ];
  const tokenEngine: TokenEnginePort = {
    defaults: () =>
      Promise.resolve({ preset: 'ns-one', presets: ['ns-one', 'studio-utility'], sources: {} }),
    outputFiles: () => Promise.resolve(names),
    build: (options) => {
      calls.push(options);
      return Promise.resolve({
        preset: options.preset!,
        files: Object.fromEntries(names.map((name) => [name, `${options.preset}:${name}`])),
      });
    },
  };
  return { fs, tokenEngine, calls };
}

Deno.test('removing an applied theme preserves custom stylesheet content and compiled token outputs', async () => {
  for (const only of ['theme', undefined]) {
    const deps = await presetFixture();
    const custom = "@import './app.css';\n.app { color: rebeccapurple; }\n";
    await deps.fs.writeFile('/app/assets/styles.css', custom);
    await deps.fs.writeFile('/app/assets/fonts.json', 'app font metadata');
    await applyUiPreset({ root: '/app', preset: 'studio-utility', only }, deps);
    const stylesheet = await deps.fs.readFile('/app/assets/styles.css');
    const before = new Map(
      [...deps.fs.getFiles()].filter(([path]) => path.startsWith('/app/assets/')),
    );
    const config = await deps.fs.readFile('/app/tokens.config.json');
    const removed = await removeUiRegistry('/app', 'theme-studio-utility', deps);
    assertEquals(await deps.fs.readFile('/app/assets/styles.css'), stylesheet);
    assertStringIncludes(stylesheet, "@import './app.css';");
    assertStringIncludes(stylesheet, '.app { color: rebeccapurple; }');
    for (const [path, content] of before) {
      if (path.endsWith('/styles.css')) continue;
      assertEquals(await deps.fs.readFile(path), content, path);
      assertEquals(removed.includes(path), false);
    }
    assertEquals(await deps.fs.readFile('/app/tokens.config.json'), config);
    assertEquals((await readUiLock('/app', deps.fs))!.items['theme-studio-utility'], undefined);
    assertEquals(
      await deps.fs.exists('/app/.agents/skills/fresh-ui-theme-studio-utility/DESIGN.md'),
      false,
    );
    await buildAppTokens({ root: '/app' }, deps);
    assertEquals(deps.calls.at(-1)!.preset, 'studio-utility');
  }
});

Deno.test('token-only preset application delegates to S1 and preserves app code, fonts, source and semantic overrides', async () => {
  const deps = await presetFixture();
  const { fs } = deps;
  await fs.writeFile('/app/components/ui/button.tsx', 'app-customized component');
  await fs.writeFile('/app/assets/fonts.json', 'app fonts');
  const override = '{"semantic":{}}';
  await fs.writeFile('/app/tokens/semantic.tokens.json', override);
  await applyUiPreset({ root: '/app', preset: 'studio-utility', only: 'theme' }, deps);
  assertEquals(deps.calls[0].override, override);
  const themeLock = (await readUiLock('/app', fs))!;
  assertEquals(
    themeLock.items['theme-studio-utility'].files.filter((file) =>
      file.managed && file.target.endsWith('tokens.css')
    ).map((file) => file.hash),
    [await uiContentHash('studio-utility:tokens.css')],
  );
  assertEquals(await fs.readFile('/app/components/ui/button.tsx'), 'app-customized component');
  assertEquals(await fs.readFile('/app/assets/fonts.json'), 'app fonts');
  assertStringIncludes(
    await fs.readFile('/app/.agents/skills/fresh-ui-theme-studio-utility/DESIGN.md'),
    'Studio',
  );
  assertEquals(JSON.parse(await fs.readFile('/app/tokens.config.json')), {
    version: 1,
    preset: 'studio-utility',
    override: 'tokens/semantic.tokens.json',
  });
  await buildAppTokens({ root: '/app' }, deps);
  assertEquals(deps.calls[1].preset, 'studio-utility');
  assertEquals(deps.calls[1].override, override);
  const tokens = await fs.readFile('/app/assets/tokens.css');
  const config = await fs.readFile('/app/tokens.config.json');
  await applyUiPreset({ root: '/app', preset: 'ns-one', only: 'font' }, deps);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), tokens);
  assertEquals(await fs.readFile('/app/tokens.config.json'), config);
  assertEquals(await fs.readFile('/app/assets/fonts.json'), 'ns-one:fonts.json');
});

Deno.test('bad preset, edited docs, missing sources and font failures leave the entire initialization/apply plan untouched', async () => {
  const deps = await presetFixture();
  const { fs } = deps;
  const initial = new Map(fs.getFiles());
  await assertRejects(
    () =>
      applyUiPreset({ root: '/app', preset: 'invalid-theme', initializeNames: ['button'] }, deps),
    Error,
    'Unknown token preset',
  );
  assertEquals(fs.getFiles(), initial);
  await applyUiPreset({ root: '/app', preset: 'studio-utility' }, deps);
  await fs.writeFile('/app/.agents/skills/fresh-ui-theme-studio-utility/SKILL.md', 'edited docs');
  const before = new Map(fs.getFiles());
  await assertRejects(
    () => applyUiPreset({ root: '/app', preset: 'studio-utility' }, deps),
    UiRegistryConflictError,
    'SKILL.md',
  );
  assertEquals(fs.getFiles(), before);
  await fs.writeFile(
    '/app/tokens.config.json',
    '{"version":1,"preset":"ns-one","sourceRoot":"missing"}',
  );
  const withConfig = new Map(fs.getFiles());
  await assertRejects(() => applyUiPreset({ root: '/app', preset: 'ns-one' }, deps));
  assertEquals(fs.getFiles(), withConfig);
  await fs.remove('/app/tokens.config.json');
  const beforeFont = new Map(fs.getFiles());
  await assertRejects(
    () =>
      applyUiPreset({
        root: '/app',
        preset: encodeUiPreset({ version: 1, theme: 'ns-one', font: 'button' }),
      }, deps),
    Error,
    'font',
  );
  assertEquals(fs.getFiles(), beforeFont);
});

Deno.test('preset filters retain custom token sources and install a font without rewriting theme or component code', async () => {
  const deps = await presetFixture();
  const { fs } = deps;
  const { freshUiRegistryJson, FRESH_UI_REGISTRY_CONTENT } = await import(
    '@netscript/fresh-ui/registry'
  );
  const registry: Registry = {
    ...freshUiRegistryJson,
    items: [...freshUiRegistryJson.items, {
      name: 'font-fixture',
      type: 'registry:font',
      font: {
        family: 'Inter',
        provider: 'google',
        import: 'Inter',
        variable: '--app-font',
        selector: '.app-heading',
        weight: ['400'],
        dependency: 'npm:clsx@^2.1.1',
      },
    }],
  };
  const edges = {
    ...deps,
    builtin: () => Promise.resolve({ registry, content: FRESH_UI_REGISTRY_CONTENT }),
  };
  await fs.writeFile(
    '/app/tokens.config.json',
    JSON.stringify({
      version: 1,
      preset: 'ns-one',
      sourceRoot: 'tokens/source',
      override: 'semantic.json',
    }),
  );
  await fs.writeFile('/app/tokens/source/tokens.resolver.json', '{}');
  await fs.writeFile('/app/tokens/source/base.tokens.json', '{}');
  await fs.writeFile('/app/semantic.json', '{"semantic":{}}');
  await applyUiPreset({ root: '/app', preset: 'studio-utility' }, edges);
  assertEquals(deps.calls[0].sources, { 'tokens.resolver.json': '{}', 'base.tokens.json': '{}' });
  assertEquals(JSON.parse(await fs.readFile('/app/tokens.config.json')), {
    version: 1,
    preset: 'studio-utility',
    sourceRoot: 'tokens/source',
    override: 'semantic.json',
  });
  const tokens = await fs.readFile('/app/assets/tokens.css');
  const calls = deps.calls.length;
  await applyUiPreset({
    root: '/app',
    preset: encodeUiPreset({ version: 1, theme: 'ns-one', font: 'font-fixture' }),
    only: 'font',
  }, edges);
  assertEquals(deps.calls.length, calls);
  assertEquals(await fs.readFile('/app/assets/tokens.css'), tokens);
  const css = [...fs.getFiles()].find(([path]) => path.includes('/registry/font-fixture-'))![1];
  assertStringIncludes(css, 'family=Inter:wght@400');
  assertStringIncludes(css, '.app-heading { font-family: var(--app-font); }');
  assertStringIncludes(await fs.readFile('/app/deno.json'), 'npm:clsx@^2.1.1');
});

Deno.test('G-1: re-applying a preset never reads a lock-tracked file linked out of the app', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-ui-preset-link-' });
  const root = join(fixture, 'app');
  const secret = join(fixture, 'outside', 'secret.css');
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    await Deno.mkdir(dirname(secret));
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');
    await Deno.writeTextFile(secret, 'outside');
    const reads: string[] = [];
    const fs = new DenoFileSystem();
    const readFile = fs.readFile.bind(fs);
    fs.readFile = (path) => (reads.push(path), readFile(path));
    const deps = { fs, tokenEngine: (await presetFixture()).tokenEngine };
    await applyUiPreset({ root, preset: 'studio-utility', only: 'theme' }, deps);
    const managed = (await readUiLock(root, fs))!.items['theme-studio-utility'].files
      .find((file) => file.managed && file.target.endsWith('tokens.css'))!.target;
    await Deno.remove(join(root, managed));
    await Deno.symlink(secret, join(root, managed));
    const lock = await Deno.readTextFile(join(root, 'fresh-ui.lock.json'));
    reads.length = 0;
    // A font-only preset leaves the theme installed, so only the lock-baseline refresh sees it.
    const error = await assertRejects(() =>
      applyUiPreset({ root, preset: 'ns-one', only: 'font' }, deps)
    );
    assertInstanceOf(error, PathContainmentError);
    assertEquals(error.violation, 'link-escape');
    assertEquals(reads.filter((path) => path.endsWith(managed)), []);
    assertEquals(await Deno.readTextFile(join(root, 'fresh-ui.lock.json')), lock);
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('#2869: ui:apply --preset and ui:init --preset reject symlinked tokens/linked.json and assets/tokens.css before any outside read or write', async () => {
  const fixture = await Deno.makeTempDir({ prefix: 'netscript-ui-preset-token-link-' });
  const root = join(fixture, 'app');
  const outside = join(fixture, 'outside');
  try {
    await Deno.mkdir(join(root, 'routes'), { recursive: true });
    await Deno.mkdir(join(root, 'tokens'), { recursive: true });
    await Deno.mkdir(join(root, 'assets'), { recursive: true });
    await Deno.mkdir(outside, { recursive: true });
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');

    const secretJson = join(outside, 'secret.json');
    const secretCss = join(outside, 'secret.css');
    await Deno.writeTextFile(secretJson, '{"semantic":{}}');
    await Deno.writeTextFile(secretCss, '/* outside-secret */\n');

    const reads: string[] = [];
    const writes: string[] = [];
    const fs = new DenoFileSystem();
    const readFile = fs.readFile.bind(fs);
    const writeFile = fs.writeFile.bind(fs);
    fs.readFile = (path) => {
      reads.push(path);
      return readFile(path);
    };
    fs.writeFile = (path, content) => {
      writes.push(path);
      return writeFile(path, content);
    };
    const presetEnv = await presetFixture();
    const deps = { fs, tokenEngine: presetEnv.tokenEngine };

    // Case 1: tokens/linked.json symlinked outside the app
    await Deno.symlink(secretJson, join(root, 'tokens', 'linked.json'));
    await Deno.writeTextFile(
      join(root, TOKEN_CONFIG_FILE),
      JSON.stringify({ version: 1, preset: 'studio-utility', override: 'tokens/linked.json' }),
    );
    for (
      const input of [
        { root, preset: 'studio-utility' },
        { root, preset: 'studio-utility', initializeNames: DEFAULT_UI_INIT_ITEMS },
      ]
    ) {
      reads.length = 0;
      writes.length = 0;
      const err = await assertRejects(() => applyUiPreset(input, deps));
      assertInstanceOf(err, PathContainmentError);
      assertEquals(err.violation, 'link-escape');
      assertEquals(reads.filter((p) => p.includes('linked.json') || p.includes('secret.json')), []);
      assertEquals(writes, []);
      assertEquals(presetEnv.calls.length, 0);
    }

    // Case 2: assets/tokens.css symlinked outside the app
    await Deno.remove(join(root, TOKEN_CONFIG_FILE));
    await Deno.remove(join(root, 'tokens', 'linked.json'));
    await Deno.symlink(secretCss, join(root, 'assets', 'tokens.css'));
    for (
      const input of [
        { root, preset: 'studio-utility' },
        { root, preset: 'studio-utility', initializeNames: DEFAULT_UI_INIT_ITEMS },
      ]
    ) {
      reads.length = 0;
      writes.length = 0;
      const err = await assertRejects(() => applyUiPreset(input, deps));
      assertInstanceOf(err, PathContainmentError);
      assertEquals(err.violation, 'link-escape');
      assertEquals(reads.filter((p) => p.includes('tokens.css') || p.includes('secret.css')), []);
      assertEquals(writes, []);
      assertEquals(presetEnv.calls.length, 0);
      assertEquals(await Deno.readTextFile(secretCss), '/* outside-secret */\n');
    }
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('#2869: uiTargetPath protects tokens.config.json alongside components.json and fresh-ui.lock.json', () => {
  const config = UiConfigSchema.parse({});
  for (const target of ['~/tokens.config.json', 'tokens.config.json', 'TOKENS.CONFIG.JSON']) {
    assertThrows(
      () =>
        uiTargetPath('/app', {
          path: 'tokens.config.json',
          type: 'registry:file',
          target,
        }, config),
      Error,
      'replace app registry metadata',
    );
  }
});
