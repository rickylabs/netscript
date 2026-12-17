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
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch((error) => {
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
  if (dev) {
    // Vite reloads the route while keeping the same main.ts App alive.
    const route = join(app, 'routes/npm-probe.ts');
    const source = await Deno.readTextFile(route);
    await Deno.writeTextFile(route, source.replace('one:', 'two:'));
    await waitForRoute(url + '/npm-probe', 'two:function', 'one:function');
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
    await exercise(app, true);
    await runCommand(Deno.execPath(), ['task', 'build'], app);
    await exercise(app, false);
    assertEquals(await Deno.readTextFile(lock), expected);
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});
