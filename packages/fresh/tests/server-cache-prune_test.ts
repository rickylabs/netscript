import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createNetScriptVitePlugin } from '../src/application/vite/vite.ts';

interface MinimalPlugin {
  readonly name?: string;
  readonly enforce?: string;
  resolveId?: (source: string, importer?: string) => string | null | undefined;
  load?: (id: string) => string | null | undefined;
}

function flattenPlugins(input: unknown): MinimalPlugin[] {
  if (!Array.isArray(input)) {
    return input && typeof input === 'object' ? [input as MinimalPlugin] : [];
  }
  return input.flatMap((entry) => flattenPlugins(entry));
}

Deno.test('createNetScriptVitePlugin attaches server-cache pruner only when unifiedRuntime.serverCache is false', () => {
  const defaultPlugins = flattenPlugins(
    createNetScriptVitePlugin({
      unifiedRuntime: { serverDir: false, preset: 'bun' },
    }),
  );
  assertEquals(
    defaultPlugins.some((p) => p.name === 'netscript:prune-server-cache'),
    false,
    'Default unifiedRuntime must keep default server cache enabled',
  );

  const prunedPlugins = flattenPlugins(
    createNetScriptVitePlugin({
      unifiedRuntime: { serverDir: false, preset: 'bun', serverCache: false },
    }),
  );
  const pruner = prunedPlugins.find((p) => p.name === 'netscript:prune-server-cache');
  assert(pruner, 'Expected netscript:prune-server-cache plugin when serverCache is false');
  assertEquals(pruner.enforce, 'pre');

  const resolved = pruner.resolveId?.(
    './default-server-cache.ts',
    '/workspace/packages/fresh/src/runtime/server/define-fresh-app.ts',
  );
  assert(typeof resolved === 'string' && resolved.startsWith('\0'), 'Expected virtual module id');
  assertEquals(
    pruner.resolveId?.('./default-server-cache.ts', '/workspace/unrelated/file.ts'),
    null,
    'Must not intercept unrelated importers',
  );
  assertEquals(
    pruner.resolveId?.('./default-server-cache.ts', '/workspace/custom/define-fresh-app-helper.ts'),
    null,
    'Must not match arbitrary paths containing define-fresh-app substring',
  );
  const loaded = pruner.load?.(resolved);
  assert(
    typeof loaded === 'string' && loaded.includes('installDefaultServerCache') &&
      !loaded.includes('@netscript/kv') && !loaded.includes('@netscript/sdk'),
    'Pruned module must export a zero-import no-op',
  );
});

async function buildDefineFreshAppFixture(
  dir: string,
  serverCache: boolean,
  options: { preset?: 'deno-server' | 'node-server' | 'bun'; fetchEntry?: boolean } = {},
): Promise<{ success: boolean; log: string }> {
  const freshPkgRoot = new URL('../', import.meta.url);
  const script = `
    import { createBuilder } from "vite";
    import { createNetScriptVitePlugin } from "./src/application/vite/vite.ts";
    const extra = JSON.parse(Deno.args[2] || "{}");
    const builder = await createBuilder({
      configFile: false,
      root: Deno.args[0],
      plugins: createNetScriptVitePlugin({
        appRoot: Deno.args[0],
        unifiedRuntime: {
          serverDir: false,
          preset: extra.preset ?? "bun",
          serverCache: Deno.args[1] === "true",
          ...(extra.fetchEntry ? { fetchEntry: true } : {}),
        },
      }),
    });
    await builder.buildApp();
  `;
  const child = await new Deno.Command(Deno.execPath(), {
    cwd: freshPkgRoot,
    args: [
      'eval',
      '--frozen',
      '--unstable-kv',
      script,
      dir,
      String(serverCache),
      JSON.stringify(options),
    ],
    env: { ...Deno.env.toObject(), DENO_NO_PROMPT: '1' },
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decoder = new TextDecoder();
  return {
    success: child.success,
    log: decoder.decode(child.stdout) + decoder.decode(child.stderr),
  };
}

async function listServerFiles(root: string, prefix = ''): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(root)) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(root, entry.name);
    if (entry.isDirectory) found.push(...await listServerFiles(full, rel));
    else if (entry.isFile) found.push(rel);
  }
  return found.sort();
}

Deno.test('Nitro bun build with unifiedRuntime.serverCache: false eliminates _ssr/kv.mjs completely', async () => {
  const tmpBase = fileURLToPath(new URL('../../../.llm/tmp', import.meta.url));
  await Deno.mkdir(tmpBase, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: tmpBase, prefix: 'fresh-prune-' });
  try {
    const files: Record<string, string> = {
      'main.ts': `import { defineFreshApp } from '@netscript/fresh/server';
export const app = defineFreshApp({ name: 'prune-fixture', telemetry: false });`,
      'routes/index.tsx': `export default function Home() { return <h1>pruned ok</h1>; }`,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, rel);
      await Deno.mkdir(dirname(target), { recursive: true });
      await Deno.writeTextFile(target, content);
    }

    const pruned = await buildDefineFreshAppFixture(dir, false);
    assert(pruned.success, pruned.log);

    const outDir = join(dir, '.output');
    const nitroJson = JSON.parse(await Deno.readTextFile(join(outDir, 'nitro.json')));
    assertEquals(nitroJson.preset, 'bun');
    assertStringIncludes(
      await Deno.readTextFile(join(outDir, 'package.json')),
      'bun run ./server/index.mjs',
    );

    const kvChunkRe = /(?:^|\/)kv(?:-[^/]+)?\.mjs$/;
    const prunedServerFiles = await listServerFiles(join(outDir, 'server'));
    assertEquals(
      prunedServerFiles.some((f) => kvChunkRe.test(f)),
      false,
      `Expected zero kv chunk when serverCache is false, got: ${prunedServerFiles.join(', ')}`,
    );
    for (const rel of prunedServerFiles) {
      if (!rel.endsWith('.mjs')) continue;
      const body = await Deno.readTextFile(join(outDir, 'server', rel));
      assert(
        !body.includes('KvCacheStore'),
        `Unexpected KvCacheStore retained in ${rel} when serverCache is false`,
      );
      assert(
        !/import\(["']\.\/kv(?:-[^"']+)?\.mjs["']\)/.test(body),
        `Unexpected dynamic kv chunk import retained in ${rel}`,
      );
    }

    // Contrast: default serverCache: true preserves the KV cache wiring.
    await Deno.remove(outDir, { recursive: true });
    const withCache = await buildDefineFreshAppFixture(dir, true);
    assert(withCache.success, withCache.log);
    const defaultServerFiles = await listServerFiles(join(outDir, 'server'));
    assert(
      defaultServerFiles.some((f) => kvChunkRe.test(f)),
      `Expected _ssr/kv*.mjs chunk when serverCache is true, got: ${defaultServerFiles.join(', ')}`,
    );

    // Explicit defineFreshApp({ serverCache: true }) fails fast if Vite pruned serverCache.
    await Deno.remove(outDir, { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'main.ts'),
      `import { defineFreshApp } from '@netscript/fresh/server';
export const app = defineFreshApp({ name: 'conflict-fixture', telemetry: false, serverCache: true });`,
    );
    const conflictBuild = await buildDefineFreshAppFixture(dir, false);
    assert(conflictBuild.success, conflictBuild.log);
    const ssrEntry = join(outDir, 'server/_ssr/ssr.mjs');
    const boot = await new Deno.Command(Deno.execPath(), {
      args: ['eval', `await import(${JSON.stringify(pathToFileURL(ssrEntry).href)});`],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(boot.success, false, 'Expected pruned build + explicit serverCache: true to fail');
    assertStringIncludes(
      new TextDecoder().decode(boot.stderr),
      'defineFreshApp({ serverCache: true }) conflicts with Vite unifiedRuntime.serverCache: false.',
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('createNetScriptVitePlugin emits server/fetch.mjs only when unifiedRuntime.fetchEntry is true', async () => {
  const tmpBase = fileURLToPath(new URL('../../../.llm/tmp', import.meta.url));
  await Deno.mkdir(tmpBase, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: tmpBase, prefix: 'fresh-fetch-entry-' });
  try {
    const files: Record<string, string> = {
      'main.ts': `import { defineFreshApp } from '@netscript/fresh/server';
export const app = defineFreshApp({ name: 'fetch-entry-fixture', telemetry: false });`,
      'routes/index.tsx': `export default function Home() { return <h1>fetch-entry ok</h1>; }`,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, rel);
      await Deno.mkdir(dirname(target), { recursive: true });
      await Deno.writeTextFile(target, content);
    }

    const withoutOpt = await buildDefineFreshAppFixture(dir, false, { preset: 'deno-server' });
    assert(withoutOpt.success, withoutOpt.log);
    const outDir = join(dir, '.output');
    const defaultFiles = await listServerFiles(join(outDir, 'server'));
    assert(!defaultFiles.includes('fetch.mjs'), 'Expected no fetch.mjs without fetchEntry: true');
    assert(
      !defaultFiles.includes('fetch.d.mts'),
      'Expected no fetch.d.mts without fetchEntry: true',
    );

    await Deno.remove(outDir, { recursive: true });
    const withOpt = await buildDefineFreshAppFixture(dir, false, {
      preset: 'deno-server',
      fetchEntry: true,
    });
    assert(withOpt.success, withOpt.log);
    const optFiles = await listServerFiles(join(outDir, 'server'));
    assert(optFiles.includes('fetch.mjs'), 'Expected fetch.mjs with fetchEntry: true');
    assert(optFiles.includes('fetch.d.mts'), 'Expected fetch.d.mts with fetchEntry: true');
    const mod = (await import(pathToFileURL(join(outDir, 'server/fetch.mjs')).href)).default;
    const res = await mod.fetch(new Request('https://example.org/'));
    assertEquals(res.status, 200);
    assertStringIncludes(await res.text(), 'fetch-entry ok');
    await mod.close();
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
