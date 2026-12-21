import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { runtimeCatalogDependencies } from './runtime-catalog-dependencies.ts';

Deno.test('published manifest declares every catalog-backed Fresh runtime dependency', async () => {
  const manifest = JSON.parse(
    await Deno.readTextFile(new URL('../deno.json', import.meta.url)),
  ) as { exports?: Record<string, string>; imports?: Record<string, string> };

  assertEquals(
    manifest.exports?.['./defer/island'],
    './src/application/defer/island.ts',
    'The defer island must remain available through its narrow package subpath',
  );

  for (const name of runtimeCatalogDependencies) {
    assertEquals(manifest.imports?.[name], 'catalog:', name);
  }
});

async function run(
  cwd: string | URL,
  command: string,
  args: string[],
  env?: Record<string, string>,
) {
  const result = await new Deno.Command(command, { args, cwd, env }).output();
  const text = new TextDecoder();
  assertEquals(result.code, 0, text.decode(result.stderr) + text.decode(result.stdout));
}

// Exercise the actual archive outside the workspace. An undeclared runtime
// import can otherwise succeed via a contributor's existing global cache.
Deno.test('packed catalog dependencies support Vite 8 SSR with a cold Deno cache', async () => {
  const root = await Deno.makeTempDir({ prefix: 'fresh-pack-' });
  const deno = Deno.execPath();
  const env = { DENO_DIR: join(root, 'cache') };
  try {
    const archive = join(root, 'fresh.tgz');
    await run(new URL('../', import.meta.url), deno, [
      'pack',
      '--allow-dirty',
      '--output',
      archive,
    ]);
    await run(root, 'tar', ['-xzf', archive]);
    const pkg = JSON.parse(await Deno.readTextFile(join(root, 'package', 'package.json')));
    const { catalog } = JSON.parse(
      await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)),
    );
    const imports: Record<string, string> = {};
    for (const name of [...runtimeCatalogDependencies, 'preact', 'preact-render-to-string']) {
      // Deno pack emits npm ranges in package.json and removes the npm: prefix.
      assertEquals(pkg.dependencies[name], '^' + catalog[name].replace(/^\^/, ''), name);
      imports[name] = 'npm:' + name + '@' + catalog[name];
    }
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ workspace: [], nodeModulesDir: 'auto', imports }),
    );
    await Deno.writeTextFile(
      join(root, 'render.js'),
      `
import { dehydrateQueryClient, hydrateFromDehydrated } from './package/src/application/query/hydration.js';
import { QueryClient } from '@tanstack/query-core';
import { QueryClientProvider } from '@tanstack/preact-query';
import { signal } from '@preact/signals';
import { useLiveQuery } from '@tanstack/react-db';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
const client = new QueryClient();
client.setQueryData(['probe'], signal('cold').value);
if (typeof useLiveQuery !== 'function') throw new Error('missing DB hook');
const target = new QueryClient();
hydrateFromDehydrated(target, JSON.parse(JSON.stringify(dehydrateQueryClient(client))));
const data = target.getQueryData(['probe']);
export const html = renderToString(h(QueryClientProvider, { client: target }, h('span', null, data)));
`,
    );
    await Deno.writeTextFile(
      join(root, 'probe.ts'),
      `
import {createServer, version} from 'vite';
if (!version.startsWith('8.')) throw new Error(version);
const server = await createServer({
  configFile:false, server:{middlewareMode:true,hmr:false,watch:null,ws:false},
  optimizeDeps:{noDiscovery:true},
});
try {
  const {html} = await server.ssrLoadModule('/render.js');
  if (html !== '<span>cold</span>') throw new Error(String(html));
} finally {
  await server.close();
}
`,
    );
    await run(root, deno, ['install', '--lockfile-only']);
    await run(root, deno, ['ci'], env);
    // Install the matching, unpublished SDK archive so Vite resolves its actual subpath exports.
    const sdkArchive = join(root, 'sdk.tgz');
    await run(new URL('../../sdk/', import.meta.url), deno, [
      'pack',
      '--allow-dirty',
      '--output',
      sdkArchive,
    ]);
    const sdk = join(root, 'node_modules', '@netscript', 'sdk');
    await Deno.mkdir(sdk, { recursive: true });
    await run(root, 'tar', ['-xzf', sdkArchive, '--strip-components=1', '-C', sdk]);
    await run(root, deno, ['run', '-A', '--frozen', '--cached-only', 'probe.ts'], env);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
