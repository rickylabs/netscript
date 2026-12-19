import { assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, relative } from '@std/path';
import { installGeneratedProbe } from '../../src/application/gates/scaffold/install-generated-probe.ts';
import {
  prepareReadmeFixture,
  README_REFERENCE_LOCK,
  runCommand,
} from '../../src/application/gates/scaffold/verify-clean-clone-readme.ts';

const host = '127.0.0.1';
const RESAVE_INTERVAL_MS = 1_000;

interface Edit {
  /** Text that the route returned before the edit. */
  readonly previous: string;
  readonly file: string;
  readonly source: string;
}

async function waitForRoute(url: string, expected: string, edit?: Edit) {
  // The first request includes SSR compilation. Use the route's full startup
  // budget without restarting the deadline on a retry.
  const signal = AbortSignal.timeout(30_000);
  let saved = Date.now();
  while (!signal.aborted) {
    const response = await fetch(url, { signal }).catch((error) => {
      if (
        !(error instanceof TypeError && String(error.cause ?? error).includes('Connection refused'))
      ) {
        throw error;
      }
    });
    if (response) {
      const text = await response.text();
      assertEquals(response.status, 200, text.slice(0, 600));
      if (text !== edit?.previous) {
        assertEquals(text, expected);
        return;
      }
    }
    // Vite's file watcher can drop a change that closely follows another change
    // to the same file, and it reports nothing later. Save the same source again.
    // Only the edited file is saved, so a route that imports it must still update
    // through the module graph.
    if (edit && Date.now() - saved >= RESAVE_INTERVAL_MS) {
      await Deno.writeTextFile(edit.file, edit.source);
      saved = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for ' + url + ' to return ' + expected);
}

async function editFile(url: string, expected: string, edit: Edit) {
  await Deno.writeTextFile(edit.file, edit.source);
  await waitForRoute(url, expected, edit);
}

async function exercise(app: string, mode: 'dev' | 'built' | 'linked') {
  const listener = Deno.listen({ hostname: host, port: 0 });
  const port = String(listener.addr.port);
  listener.close();
  const url = 'http://' + host + ':' + port;
  const { tasks } = JSON.parse(await Deno.readTextFile(join(app, 'deno.json')));
  // Run the generated entrypoints directly so the process we stop owns the listener.
  const args = mode !== 'built'
    ? ['vite', '--configLoader', 'native', '--host', host, '--port', port, '--strictPort']
    : ['--cached-only', ...tasks.start.replace('deno run -A ', '').split(' ')];
  await using _child = new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', '--frozen', ...args],
    cwd: app,
    env: { PORT: port, HOST: host, NITRO_PORT: port, NITRO_HOST: host },
    stdout: 'null',
    stderr: 'inherit',
  }).spawn();
  await waitForRoute(url + '/kv-probe', 'function');
  await waitForRoute(url + '/npm-probe', mode === 'dev' ? 'one:function' : 'two:function');
  await waitForRoute(url + '/alias-probe', mode === 'dev' ? 'c' : '/a/b');
  if (mode === 'dev') {
    // Vite reloads the route while keeping the same main.ts App alive.
    const route = join(app, 'routes/npm-probe.ts');
    const source = await Deno.readTextFile(route);
    await editFile(url + '/npm-probe', 'two:function', {
      previous: 'one:function',
      file: route,
      source: source.replace('one:', 'two:'),
    });
    // This dependency reaches the graph only through a Vite workspace alias.
    // Its edit must update the page without another write to the route.
    await editFile(url + '/alias-probe', '/a/b', {
      previous: 'c',
      file: join(app, '../../plugins/workers/streams/mod.ts'),
      source: "export { dirname as basename } from 'jsr:@std/path@1';\n",
    });
    await waitForRoute(url + '/kv-probe', 'function');
  } else if (mode === 'linked') {
    // The generated app has node_modules. A linked plugin can import the
    // checkout's SDK, where the same bare package is resolved by Deno only.
    const streams = join(app, '../../plugins/workers/streams');
    const plugin = join(streams, 'mod.ts');
    const original = await Deno.readTextFile(plugin);
    const sdk = fromFileUrl(
      new URL('../../../../sdk/src/client/service-client.ts', import.meta.url),
    );
    const sdkPath = relative(streams, sdk).replaceAll('\\', '/');
    await editFile(url + '/alias-probe', 'function', {
      previous: '/a/b',
      file: plugin,
      source: `import { createServiceClient } from ${JSON.stringify(sdkPath)};
       export const basename = () => typeof createServiceClient;\n`,
    });
    await editFile(url + '/alias-probe', '/a/b', {
      previous: 'function',
      file: plugin,
      source: original,
    });
    await waitForRoute(url + '/kv-probe', 'function');
  }
}

Deno.test('generated Vite dev reload and Nitro start resolve npm and workspace KV dependencies', async () => {
  const repo = fromFileUrl(new URL('../../../../../', import.meta.url));
  const scratch = join(repo, '.llm/tmp');
  await Deno.mkdir(scratch, { recursive: true });
  const parent = await Deno.makeTempDir({ dir: scratch, prefix: 'vite-ssr-' });
  try {
    const { projectRoot, entrypoints } = await prepareReadmeFixture(repo, parent);
    const app = dirname(entrypoints[1]);
    const lock = join(projectRoot, 'deno.lock');
    const expected = await Deno.readTextFile(join(repo, README_REFERENCE_LOCK));
    await Deno.writeTextFile(lock, expected);
    await installGeneratedProbe(projectRoot, entrypoints, 'frozen');
    const { catalog: { ioredis } } = JSON.parse(
      await Deno.readTextFile(join(projectRoot, 'deno.json')),
    );
    // The app has no ioredis alias. Its KV dependency declares the bare import
    // in its own package.json, while a registry consumer gets an npm: import.
    await Deno.writeTextFile(
      join(app, 'routes/kv-probe.ts'),
      `
      import { RedisKvAdapter } from '../../../packages/kv/redis.ts';
      export const handler = { GET: () => new Response(typeof RedisKvAdapter) };
    `,
    );
    await Deno.writeTextFile(
      join(app, 'routes/npm-probe.ts'),
      `
      import { Redis } from 'npm:ioredis@${ioredis}';
      export const handler = { GET: () => new Response("one:" + typeof Redis) };
    `,
    );
    const streams = join(projectRoot, 'plugins/workers/streams');
    await Deno.mkdir(streams, { recursive: true });
    await Deno.writeTextFile(
      join(streams, 'mod.ts'),
      "export { basename } from 'jsr:@std/path@1/basename';\n",
    );
    await Deno.writeTextFile(
      join(app, 'routes/alias-probe.ts'),
      `
      import { createORPCClient } from '@orpc/client';
      import { basename } from '@plugins/workers/streams';
      export const handler = { GET: () => new Response(
        typeof createORPCClient === 'function' ? basename('/a/b/c') : 'missing'
      ) };
    `,
    );
    await exercise(app, 'dev');
    await runCommand(Deno.execPath(), ['task', 'build'], app);
    await exercise(app, 'built');
    assertEquals(await Deno.readTextFile(lock), expected);

    // Local plugin install exposes these mappings at the workspace root.
    // Keep the clean README lock assertion above separate from this mutation.
    const manifest = join(projectRoot, 'deno.json');
    const config = JSON.parse(await Deno.readTextFile(manifest));
    config.imports ??= {};
    for (const id of ['@orpc/client', '@orpc/contract']) {
      config.imports[id] = 'npm:' + id + '@' + config.catalog[id];
    }
    await Deno.writeTextFile(manifest, JSON.stringify(config));
    await installGeneratedProbe(projectRoot, 'workspace');
    const installed = await Deno.readTextFile(lock);
    await exercise(app, 'linked');
    assertEquals(await Deno.readTextFile(lock), installed);
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});
