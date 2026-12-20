import {
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { dirname, join } from '@std/path';
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import { TOKEN_CONFIG_FILE, TOKEN_OVERRIDE_FILE } from '../../domain/tokens/token-config.ts';
import { buildAppTokens } from './build-app-tokens.ts';
import { cleanAppTokens } from './clean-app-tokens.ts';
import { initAppTokens } from './init-app-tokens.ts';
import { appTokenPath } from './token-files.ts';

const ROOT = '/workspace/apps/dashboard';
const OUTPUTS = [
  'tokens.css',
  'theme-bridge.css',
  'tokens.json',
  'fonts.json',
  'theme-preset.json',
  'presets/studio-utility.css',
];

async function fixture() {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(`${ROOT}/deno.json`, '{}');
  await fs.createDir(`${ROOT}/routes`);
  const calls: Parameters<TokenEnginePort['build']>[0][] = [];
  const tokenEngine: TokenEnginePort = {
    outputFiles: () => Promise.resolve(OUTPUTS),
    defaults: () =>
      Promise.resolve({
        preset: 'ns-one',
        presets: ['ns-one', 'studio-utility'],
        sources: {
          'tokens.resolver.json':
            '{"version":"2025.10","sets":{},"modifiers":{},"resolutionOrder":[]}',
          'semantic.tokens.json': '{}',
        },
      }),
    build: (options) => {
      calls.push(options);
      return Promise.resolve({
        preset: options.preset ?? 'ns-one',
        files: Object.fromEntries(OUTPUTS.map((name) => [name, `generated ${name}`])),
      });
    },
  };
  return { fs, tokenEngine, calls };
}

Deno.test('tokens init checks every planned file before writes and requires force', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(`${ROOT}/${TOKEN_OVERRIDE_FILE}`, 'app-owned');
  const before = dependencies.fs.getFiles();
  await assertRejects(() => initAppTokens({ root: ROOT }, dependencies), Error, '--force');
  assertEquals(dependencies.fs.getFiles(), before);
  const result = await initAppTokens(
    { root: ROOT, preset: 'studio-utility', force: true },
    dependencies,
  );
  assertEquals(result.files.length, 4);
  assertEquals(JSON.parse(await dependencies.fs.readFile(`${ROOT}/${TOKEN_CONFIG_FILE}`)), {
    version: 1,
    preset: 'studio-utility',
    sourceRoot: 'tokens/source',
    override: TOKEN_OVERRIDE_FILE,
  });
  assertEquals(await dependencies.fs.exists(`${ROOT}/assets/tokens.css`), false);
});

Deno.test('tokens build reads initialized sources and applies explicit override after settings', async () => {
  const dependencies = await fixture();
  await initAppTokens({ root: ROOT }, dependencies);
  const override = {
    semantic: { 'radius-md': { $type: 'dimension', $value: '{primitive.radius-lg}' } },
  };
  await dependencies.fs.writeFile(`${ROOT}/custom.tokens.json`, JSON.stringify(override));
  const result = await buildAppTokens({
    root: ROOT,
    preset: 'studio-utility',
    override: 'custom.tokens.json',
  }, dependencies);
  assertEquals(result.files.length, 6);
  assertEquals(dependencies.calls[0], {
    preset: 'studio-utility',
    sources: {
      'tokens.resolver.json': '{"version":"2025.10","sets":{},"modifiers":{},"resolutionOrder":[]}',
      'semantic.tokens.json': '{}',
    },
    override: JSON.stringify(override),
    previews: undefined,
  });
});

Deno.test('tokens build retains an installed registry preset and detects conventional override', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(`${ROOT}/assets/theme-preset.json`, '{"id":"studio-utility"}');
  await dependencies.fs.writeFile(`${ROOT}/${TOKEN_OVERRIDE_FILE}`, '{"semantic":{}}');
  await buildAppTokens({ root: ROOT }, dependencies);
  assertEquals(dependencies.calls[0], {
    preset: 'studio-utility',
    sources: undefined,
    override: '{"semantic":{}}',
    previews: undefined,
  });
});

Deno.test('tokens build explains how to repair a malformed generated preset', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(`${ROOT}/assets/theme-preset.json`, '{');
  const before = dependencies.fs.getFiles();
  await assertRejects(
    () => buildAppTokens({ root: ROOT }, dependencies),
    Error,
    'Invalid generated assets/theme-preset.json. Run netscript tokens build --preset',
  );
  assertEquals(dependencies.fs.getFiles(), before);
});

Deno.test('tokens build errors leave existing generated assets untouched', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(`${ROOT}/assets/tokens.css`, 'before');
  dependencies.tokenEngine.build = () =>
    Promise.reject(new Error('Semantic token must be an alias'));
  const before = dependencies.fs.getFiles();
  await assertRejects(
    () => buildAppTokens({ root: ROOT }, dependencies),
    Error,
    'must be an alias',
  );
  assertEquals(dependencies.fs.getFiles(), before);
});

Deno.test('tokens build rejects missing configured inputs instead of silently dropping them', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(
    `${ROOT}/${TOKEN_CONFIG_FILE}`,
    JSON.stringify({ version: 1, preset: 'ns-one', override: 'missing.json' }),
  );
  await assertRejects(() => buildAppTokens({ root: ROOT }, dependencies), Error, 'missing.json');
  assertEquals(dependencies.calls.length, 0);
  await dependencies.fs.writeFile(
    `${ROOT}/${TOKEN_CONFIG_FILE}`,
    JSON.stringify({ version: 1, preset: 'ns-one', sourceRoot: 'missing' }),
  );
  await assertRejects(
    () => buildAppTokens({ root: ROOT }, dependencies),
    Error,
    'tokens.resolver.json',
  );
  assertEquals(dependencies.calls.length, 0);
});

Deno.test('tokens clean removes known files and retains all app-owned files', async () => {
  const dependencies = await fixture();
  await initAppTokens({ root: ROOT }, dependencies);
  await buildAppTokens({ root: ROOT }, dependencies);
  await dependencies.fs.writeFile(`${ROOT}/assets/styles.css`, 'app stylesheet');
  await dependencies.fs.writeFile(`${ROOT}/assets/unrelated.json`, 'app data');
  await dependencies.fs.writeFile(`${ROOT}/static/owned.css`, 'app-owned static');
  assertEquals(await dependencies.fs.exists(`${ROOT}/static/presets/studio-utility.css`), true);
  assertEquals((await cleanAppTokens(ROOT, dependencies)).length, 5);
  assertEquals(await cleanAppTokens(ROOT, dependencies), []);
  assertEquals(await dependencies.fs.readFile(`${ROOT}/assets/styles.css`), 'app stylesheet');
  assertEquals(await dependencies.fs.readFile(`${ROOT}/assets/unrelated.json`), 'app data');
  assertEquals(await dependencies.fs.readFile(`${ROOT}/static/owned.css`), 'app-owned static');
  assertEquals(await dependencies.fs.exists(`${ROOT}/static/presets/studio-utility.css`), false);
  assertStringIncludes(
    await dependencies.fs.readFile(`${ROOT}/${TOKEN_CONFIG_FILE}`),
    'sourceRoot',
  );
  assertEquals(await dependencies.fs.exists(`${ROOT}/tokens/source/semantic.tokens.json`), true);
});

Deno.test('token operations reject workspace roots and escaping input paths', async () => {
  const dependencies = await fixture();
  for (const path of ['../outside.json', '/outside.json', 'tokens/../../outside.json']) {
    assertThrows(
      () => {
        appTokenPath(ROOT, path);
      },
      PathContainmentError,
    );
  }
  await assertRejects(
    () => initAppTokens({ root: '/workspace' }, dependencies),
    Error,
    'Fresh app',
  );
  await assertRejects(
    () => buildAppTokens({ root: ROOT, override: '../outside.json' }, dependencies),
    PathContainmentError,
  );
  assertEquals(dependencies.calls.length, 0);
});

Deno.test('tokens clean uses only output metadata and preserves a non-default preset for rebuild', async () => {
  const dependencies = await fixture();
  await dependencies.fs.writeFile(`${ROOT}/assets/theme-preset.json`, '{"id":"studio-utility"}');
  const defaults = dependencies.tokenEngine.defaults;
  dependencies.tokenEngine.defaults = () => {
    throw new Error('clean must not load sources/compiler');
  };
  await cleanAppTokens(ROOT, dependencies);
  assertEquals(
    await dependencies.fs.readFile(`${ROOT}/assets/theme-preset.json`),
    '{"id":"studio-utility"}',
  );
  dependencies.tokenEngine.defaults = defaults;
  await buildAppTokens({ root: ROOT }, dependencies);
  assertEquals(dependencies.calls[0].preset, 'studio-utility');
});

Deno.test('tokens init force replaces stale managed source files', async () => {
  const dependencies = await fixture();
  await initAppTokens({ root: ROOT }, dependencies);
  await dependencies.fs.writeFile(`${ROOT}/tokens/source/obsolete.tokens.json`, '{}');
  await dependencies.fs.writeFile(`${ROOT}/tokens/notes.txt`, 'keep');
  await initAppTokens({ root: ROOT, force: true }, dependencies);
  assertEquals(await dependencies.fs.exists(`${ROOT}/tokens/source/obsolete.tokens.json`), false);
  assertEquals(await dependencies.fs.readFile(`${ROOT}/tokens/notes.txt`), 'keep');
});

async function realTokenFixture() {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-tokens-symlink-' });
  const root = join(dir, 'app');
  const outside = join(dir, 'outside');
  await Deno.mkdir(join(root, 'routes'), { recursive: true });
  await Deno.mkdir(join(root, 'tokens'), { recursive: true });
  await Deno.mkdir(join(root, 'assets'), { recursive: true });
  await Deno.mkdir(outside, { recursive: true });
  await Deno.writeTextFile(join(root, 'deno.json'), '{}');
  const reads: string[] = [];
  const writes: string[] = [];
  const baseFs = new DenoFileSystem();
  const readFile = baseFs.readFile.bind(baseFs);
  const writeFile = baseFs.writeFile.bind(baseFs);
  baseFs.readFile = (path) => {
    reads.push(path);
    return readFile(path);
  };
  baseFs.writeFile = (path, content) => {
    writes.push(path);
    return writeFile(path, content);
  };
  const calls: Parameters<TokenEnginePort['build']>[0][] = [];
  const tokenEngine: TokenEnginePort = {
    outputFiles: () => Promise.resolve(OUTPUTS),
    defaults: () =>
      Promise.resolve({
        preset: 'ns-one',
        presets: ['ns-one', 'studio-utility'],
        sources: {
          'tokens.resolver.json':
            '{"version":"2025.10","sets":{},"modifiers":{},"resolutionOrder":[]}',
          'semantic.tokens.json': '{}',
        },
      }),
    build: (options) => {
      calls.push(options);
      return Promise.resolve({
        preset: options.preset ?? 'ns-one',
        files: Object.fromEntries(OUTPUTS.map((name) => [name, `generated ${name}`])),
      });
    },
  };
  return { dir, root, outside, fs: baseFs, tokenEngine, calls, reads, writes };
}

Deno.test('#2869: tokens build rejects symlinked tokens/linked.json override and source files before any outside read', async () => {
  const env = await realTokenFixture();
  try {
    const secret = join(env.outside, 'secret.json');
    await Deno.writeTextFile(
      secret,
      '{"semantic":{"secret":{"$type":"color","$value":"#123456"}}}',
    );
    const linkedOverride = join(env.root, 'tokens', 'linked.json');
    await Deno.symlink(secret, linkedOverride);

    // 1. Explicit --override pointing at symlinked tokens/linked.json
    const err1 = await assertRejects(() =>
      buildAppTokens({ root: env.root, override: 'tokens/linked.json' }, env)
    );
    assertInstanceOf(err1, PathContainmentError);
    assertEquals(err1.violation, 'link-escape');
    assertEquals(
      env.reads.filter((p) => p.includes('linked.json') || p.includes('secret.json')),
      [],
    );
    assertEquals(env.calls.length, 0);

    // 2. tokens.config.json pointing override at symlinked tokens/linked.json
    await Deno.writeTextFile(
      join(env.root, TOKEN_CONFIG_FILE),
      JSON.stringify({ version: 1, preset: 'studio-utility', override: 'tokens/linked.json' }),
    );
    env.reads.length = 0;
    const err2 = await assertRejects(() => buildAppTokens({ root: env.root }, env));
    assertInstanceOf(err2, PathContainmentError);
    assertEquals(err2.violation, 'link-escape');
    assertEquals(
      env.reads.filter((p) => p.includes('linked.json') || p.includes('secret.json')),
      [],
    );
    assertEquals(env.calls.length, 0);

    // 3. Symlinked source document inside tokens/source/
    await Deno.mkdir(join(env.root, 'tokens', 'source'), { recursive: true });
    await Deno.writeTextFile(
      join(env.root, 'tokens', 'source', 'tokens.resolver.json'),
      '{"version":"2025.10","sets":{},"modifiers":{},"resolutionOrder":[]}',
    );
    await Deno.symlink(secret, join(env.root, 'tokens', 'source', 'linked.json'));
    await Deno.writeTextFile(
      join(env.root, TOKEN_CONFIG_FILE),
      JSON.stringify({ version: 1, preset: 'studio-utility', sourceRoot: 'tokens/source' }),
    );
    env.reads.length = 0;
    const err3 = await assertRejects(() => buildAppTokens({ root: env.root }, env));
    assertInstanceOf(err3, PathContainmentError);
    assertEquals(err3.violation, 'link-escape');
    assertEquals(
      env.reads.filter((p) => p.includes('linked.json') || p.includes('secret.json')),
      [],
    );
    assertEquals(env.calls.length, 0);

    // 4. Symlinked tokens.config.json itself
    await Deno.remove(join(env.root, TOKEN_CONFIG_FILE));
    await Deno.symlink(secret, join(env.root, TOKEN_CONFIG_FILE));
    env.reads.length = 0;
    const err4 = await assertRejects(() => buildAppTokens({ root: env.root }, env));
    assertInstanceOf(err4, PathContainmentError);
    assertEquals(err4.violation, 'link-escape');
    assertEquals(
      env.reads.filter((p) => p.includes(TOKEN_CONFIG_FILE) || p.includes('secret.json')),
      [],
    );
    assertEquals(env.calls.length, 0);
  } finally {
    await Deno.remove(env.dir, { recursive: true });
  }
});

Deno.test('#2869: tokens build, init and clean reject symlinked assets/tokens.css before any outside write or delete', async () => {
  const env = await realTokenFixture();
  try {
    const outsideCss = join(env.outside, 'secret.css');
    await Deno.writeTextFile(outsideCss, '/* outside-secret */\n');
    const linkedCss = join(env.root, 'assets', 'tokens.css');
    await Deno.symlink(outsideCss, linkedCss);

    const buildErr = await assertRejects(() => buildAppTokens({ root: env.root }, env));
    assertInstanceOf(buildErr, PathContainmentError);
    assertEquals(buildErr.violation, 'link-escape');
    assertEquals(env.calls.length, 0);
    assertEquals(env.writes.length, 0);
    assertEquals(await Deno.readTextFile(outsideCss), '/* outside-secret */\n');

    const cleanErr = await assertRejects(() => cleanAppTokens(env.root, env));
    assertInstanceOf(cleanErr, PathContainmentError);
    assertEquals(cleanErr.violation, 'link-escape');
    assertEquals(await Deno.readTextFile(outsideCss), '/* outside-secret */\n');

    // Symlinked tokens/source on tokens init fails before any write.
    const outsideDir = join(env.outside, 'sources');
    await Deno.mkdir(dirname(join(outsideDir, 'x')), { recursive: true });
    await Deno.symlink(outsideDir, join(env.root, 'tokens', 'source'));
    const initErr = await assertRejects(() => initAppTokens({ root: env.root, force: true }, env));
    assertInstanceOf(initErr, PathContainmentError);
    assertEquals(initErr.violation, 'link-escape');
    assertEquals(env.writes.length, 0);
  } finally {
    await Deno.remove(env.dir, { recursive: true });
  }
});
