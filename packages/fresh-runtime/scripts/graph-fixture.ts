import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from 'node:path';
import { normalizePath, resolveConfig, type WatchOptions } from 'vite';
import { DenoGraph } from '../src/build/deno-graph.ts';
import { fresh } from '../src/build/vite-plugin.ts';

/** Installing another app can trigger file events on the shared npm cache. */
export async function verifyCacheWatch(): Promise<void> {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');
    const info = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', '--frozen'],
      cwd: root,
    }).output();
    assert(info.success);
    const cache = normalizePath(JSON.parse(new TextDecoder().decode(info.stdout)).npmCache);
    const resolve = (watch: WatchOptions | null) =>
      resolveConfig({ root, configFile: false, plugins: [fresh()[0]], server: { watch } }, 'serve');
    const { server } = await resolve({ ignored: ['**/local-scratch/**'] });
    const ignored = server.watch?.ignored;
    assert(Array.isArray(ignored) && ignored.includes('**/local-scratch/**'));
    const excluded = (path: string) =>
      ignored.some((rule) => rule instanceof RegExp && rule.test(path));
    assert(excluded(cache + '/registry.npmjs.org/@preact/signals/index.js'));
    assert(!excluded(cache + '-linked/src/mod.ts'));
    assert(!excluded(normalizePath(join(root, 'routes/index.tsx'))));
    assertEquals((await resolve(null)).server.watch, null);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/** Exercise a Vite-only alias against a cached mirror after an import edit. */
export async function verifyAliasGraph(): Promise<void> {
  const root = await Deno.makeTempDir();
  let hits = 0;
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, () => {
    hits++;
    return new Response('export const sample = "é";', {
      headers: { 'content-type': 'application/typescript' },
    });
  });
  const host = '127.0.0.1:' + server.addr.port;
  const remote = 'http://' + host + '/mirror/' + crypto.randomUUID() + '/mod.ts';
  try {
    const write = (name: string, content: string) => Deno.writeTextFile(join(root, name), content);
    await Deno.mkdir(join(root, '.fresh'));
    await Deno.mkdir(join(root, 'plugin'));
    await write(
      'deno.json',
      JSON.stringify({
        workspace: ['./plugin'],
        catalog: { rou3: '1.0.0' },
        imports: { rou3: 'catalog:' },
      }),
    );
    await write(
      'plugin/deno.json',
      JSON.stringify({
        imports: { rou3: 'npm:rou3@0.7.12', sample: remote },
      }),
    );
    const client = normalizePath(join(root, 'client.ts'));
    const alias = normalizePath(join(root, 'plugin/mod.ts'));
    await write('client.ts', 'import "rou3";');
    await write('plugin/mod.ts', 'import "rou3";');
    await write('plugin/preload.ts', 'import "sample";');
    // The Vite-only alias and the future import are installed, but unreachable
    // from the initial client entry. The server goes offline before indexing.
    const installed = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'install',
        '--allow-import=' + host,
        '--entrypoint',
        'client.ts',
        'plugin/mod.ts',
        'plugin/preload.ts',
      ],
    }).output();
    assert(installed.success, new TextDecoder().decode(installed.stderr));
    assert(hits > 0);
    await server.shutdown();
    const lock = await Deno.readTextFile(join(root, 'deno.lock'));
    const graph = new DenoGraph('http://' + host + '/mirror/');
    await graph.index({ root, client, islands: [], routes: [] }, []);
    const edge = await graph.resolve('rou3', client);
    assertEquals(edge?.target, 'npm:rou3@1.0.0');
    const [old, missing] = await Promise.all([
      graph.resolve('rou3', alias),
      graph.resolve('sample', alias),
    ]);
    assertEquals(old?.target, 'npm:rou3@0.7.12');
    assertEquals(old?.requirement, 'npm:rou3@0.7.12');
    assertEquals(await graph.resolve('rou3', alias + '?t=42'), old);
    const link = join(root, 'linked.ts');
    if (Deno.build.os !== 'windows') {
      await Deno.symlink(alias, link);
      assertEquals(await graph.resolve('rou3', link + '?v=3'), old);
    }
    assert(old?.packageRoot && old.packageRoot !== edge?.packageRoot);
    assertEquals(missing, undefined);
    await write('plugin/mod.ts', 'import "sample";');
    graph.invalidate((Deno.build.os === 'windows' ? alias : link) + '?t=42');
    const cached = await graph.resolve('sample', alias);
    assert(cached);
    assertStringIncludes(cached.target, '/.fresh/jsr/');
    assertEquals(await graph.load(cached.target), 'export const sample = "é";');
    assertEquals(await graph.resolve('rou3', alias), undefined);
    assertEquals(await graph.resolve('rou3', client), edge);
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lock);
  } finally {
    await server.shutdown();
    await Deno.remove(root, { recursive: true });
  }
}
