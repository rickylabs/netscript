import { assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join } from '@std/path';
import { installGeneratedProbe } from '../../src/application/gates/scaffold/install-generated-probe.ts';
import {
  prepareReadmeFixture,
  README_REFERENCE_LOCK,
  runCommand,
} from '../../src/application/gates/scaffold/verify-clean-clone-readme.ts';

const host = '127.0.0.1';

async function waitForRoute(url: string, expected: string, previous?: string) {
  // The first request includes SSR compilation. Use the route's full startup
  // budget without restarting the deadline on a retry.
  const signal = AbortSignal.timeout(30_000);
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
      if (text !== previous) {
        assertEquals(text, expected);
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for ' + url + ' to return ' + expected);
}

async function exercise(app: string, dev: boolean) {
  const listener = Deno.listen({ hostname: host, port: 0 });
  const port = String(listener.addr.port);
  listener.close();
  const url = 'http://' + host + ':' + port;
  // Run the generated entrypoints directly so the process we stop owns the listener.
  const args = dev
    ? ['vite', '--configLoader', 'native', '--host', host, '--port', port, '--strictPort']
    : [
      '--unstable-no-legacy-abort',
      '--cached-only',
      '--config=deno.json',
      '.output/server/index.mjs',
    ];
  await using _child = new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', '--frozen', ...args],
    cwd: app,
    env: { PORT: port, HOST: host, NITRO_PORT: port, NITRO_HOST: host },
    stdout: 'null',
    stderr: 'inherit',
  }).spawn();
  await waitForRoute(url + '/kv-probe', 'function');
  await waitForRoute(url + '/npm-probe', dev ? 'one:function' : 'two:function');
  await waitForRoute(url + '/alias-probe', dev ? 'c' : '/a/b');
  if (dev) {
    // Vite reloads the route while keeping the same main.ts App alive.
    const route = join(app, 'routes/npm-probe.ts');
    const source = await Deno.readTextFile(route);
    await Deno.writeTextFile(route, source.replace('one:', 'two:'));
    await waitForRoute(url + '/npm-probe', 'two:function', 'one:function');
    // This dependency reaches the graph only through a Vite workspace alias.
    // Its edit must update the page without another write to the route.
    await Deno.writeTextFile(
      join(app, '../../plugins/workers/streams/mod.ts'),
      "export { dirname as basename } from 'jsr:@std/path@1';\n",
    );
    await waitForRoute(url + '/alias-probe', '/a/b', 'c');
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
      import { basename } from '@plugins/workers/streams';
      export const handler = { GET: () => new Response(basename('/a/b/c')) };
    `,
    );
    await exercise(app, true);
    await runCommand(Deno.execPath(), ['task', 'build'], app);
    await exercise(app, false);
    assertEquals(await Deno.readTextFile(lock), expected);
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});
