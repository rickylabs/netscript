import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { copy, walk } from '@std/fs';
import { dirname, fromFileUrl, isAbsolute, join, relative } from '@std/path';

const repo = fromFileUrl(new URL('../../../../../', import.meta.url));
type Target = 'deno' | 'node' | 'binary';
const host = '127.0.0.1';
const decoder = new TextDecoder();
const allowed = 'https://shop.example';

async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
  const result = await new Deno.Command(Deno.execPath(), { cwd, args, env }).output();
  const text = decoder.decode(result.stdout) + decoder.decode(result.stderr);
  assert(result.success, args.join(' ') + '\n' + text.slice(-6500));
  return text;
}

async function generate(dir: string, aspire: boolean) {
  await run(repo, [
    'run',
    '--frozen',
    '-A',
    'packages/cli/bin/netscript-dev.ts',
    'init',
    'acme',
    '--path',
    dir,
    '--app-name',
    'web',
    '--db',
    'none',
    '--service',
    '--service-name',
    'orders',
    ...(aspire ? [] : ['--no-aspire']),
    '--no-git',
    '--editor',
    'none',
    '--ci',
    '--yes',
  ]);
  const root = join(dir, 'acme');
  const web = join(root, 'apps/web');
  const settings = JSON.parse(await Deno.readTextFile(join(root, 'appsettings.json'))).NetScript;
  assert(settings.Services.orders && settings.Services.orders.Enabled !== false);
  assertEquals(Boolean(settings.Apps?.web), aspire);
  // Start with the actual generated workspace. Materialize its graph once as the README
  // prescribes, then require every check and production build to keep that lock intact.
  await run(root, ['install']);
  const entries = [
    'main.ts',
    'client.ts',
    'vite.config.ts',
    '../../netscript.config.ts',
    '../../services/orders/src/main.ts',
    'routes/index.tsx',
    'routes/health.tsx',
  ];
  const lock = await Deno.readTextFile(join(root, 'deno.lock'));
  await run(web, ['check', '--unstable-kv', '--frozen', ...entries]);
  return { root, web, lock };
}

async function build(dir: string, deploy: string, mode: Target, split = false) {
  const { root, web, lock } = await generate(dir, mode !== 'binary' && !split);
  if (mode === 'deno') {
    await run(web, ['eval', '--frozen', "await import('./main.ts');"]);
    await run(web, [
      'eval',
      '--frozen',
      `
      import configure from './vite.config.ts';
      for (const [names, preset, reason] of [
        ['orders,orders', 'deno-server', 'it is in the list twice'],
        ['missing', 'deno-server', 'Available services: orders.'],
        ['orders', 'invalid', 'Unsupported Nitro preset'],
      ]) {
        Deno.env.set('NETSCRIPT_UNIFIED_SERVICES',names);
        Deno.env.set('NITRO_PRESET',preset);
        try { await configure({command:'build',mode:'production'}); }
        catch (error) { if (String(error).includes(reason)) continue; throw error; }
        throw new Error('Invalid composition accepted: '+names+' '+preset);
      }
    `,
    ]);
  }
  const preset = mode === 'node' ? 'node-server' : 'deno-server';
  // An inherited development NODE_ENV must not disable composition or the production inventory.
  const env: Record<string, string> = {
    NODE_ENV: 'development',
    NETSCRIPT_UNIFIED_SERVICES: split ? '' : 'orders',
  };
  if (mode !== 'deno') env.NITRO_PRESET = preset;
  if (split) env.VITE_ORDERS_URL = 'http://127.0.0.1:1'; // stale build input must not shadow Aspire discovery.
  if (mode === 'binary') env.NITRO_PRESET = 'node-server'; // CLI compile must choose a Deno artifact.
  if (mode === 'binary') {
    const result = await run(root, [
      'run',
      '--frozen',
      '-A',
      join(repo, 'packages/cli/bin/netscript.ts'),
      'deploy',
      'build',
      '--compile-target',
      Deno.build.target,
      '--no-cli',
      '--no-parallel',
      '--no-env-file',
      '--no-tasks',
      '--skip',
      'orders',
      '--verbose',
      '--ci',
      '--output-dir',
      join(root, 'dist'),
    ], {
      ...env,
      // Supply external inventory to the deployment planner, avoiding Docker discovery.
      ConnectionStrings__netscript: 'postgres://localhost/inventory',
      ConnectionStrings__garnet: 'redis://localhost:6379',
    });
    for (
      const token of [
        '--target=' + Deno.build.target,
        '--config=.compile-web.json',
        '--frozen',
        '--cached-only',
        '--unstable-no-legacy-abort',
        '.output/server/index.mjs',
        '.output/public',
        '.output/THIRD_PARTY_NOTICES.md',
      ]
    ) {
      assertStringIncludes(result.replaceAll('\\', '/'), token);
    }
    assert(!result.includes('--no-lock') && !result.includes('--no-check'));
    const binary = 'web' + (Deno.build.os === 'windows' ? '.exe' : '');
    await Deno.copyFile(join(root, 'dist/bin', binary), join(deploy, binary));
  } else {
    await run(web, ['task', 'build'], env);
    await copy(join(web, '.output'), join(deploy, '.output'));
  }
  assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lock);
  const output = join(mode === 'binary' ? web : deploy, '.output');
  assertEquals(JSON.parse(await Deno.readTextFile(join(output, 'nitro.json'))).preset, preset);
  const notices = await Deno.readTextFile(
    join(repo, 'packages/fresh-runtime/THIRD_PARTY_NOTICES.md'),
  );
  for (const path of ['THIRD_PARTY_NOTICES.md', 'public/THIRD_PARTY_NOTICES.txt']) {
    assertEquals(await Deno.readTextFile(join(output, path)), notices);
  }
  const manifest = JSON.parse(await Deno.readTextFile(join(output, 'public/.vite/manifest.json')));
  const files = Object.values(manifest) as { name?: string; file: string }[];
  const asset = files.find((chunk) => chunk.name === 'fresh.boot')?.file;
  assert(asset && /^assets\/fresh\.boot-[\w-]+\.mjs$/.test(asset));
  return { root, asset, bytes: await Deno.readFile(join(output, 'public', asset)), notices };
}

function port() {
  using socket = Deno.listen({ hostname: host, port: 0 });
  return socket.addr.port;
}

async function waitReady(url: string, exited: () => boolean) {
  for (let i = 0; i < 240 && !exited(); i++) {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { accept: 'application/json' },
    }).catch(() => undefined);
    if (response) return response;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('No response from ' + url);
}

async function exercise(
  deploy: string,
  mode: Target,
  data: Awaited<ReturnType<typeof build>>,
  split?: string,
) {
  const { asset, bytes, notices } = data;
  const number = port();
  const origin = 'http://' + host + ':' + number;
  const path = '.output/server/index.mjs';
  const executable = mode === 'binary'
    ? join(deploy, Deno.build.os === 'windows' ? 'web.exe' : 'web')
    : mode === 'node'
    ? 'node'
    : Deno.execPath();
  const args = mode === 'binary'
    ? []
    : mode === 'node'
    ? [path]
    : ['run', '-A', '--cached-only', '--unstable-no-legacy-abort', path];
  if (mode === 'node') {
    const version = await new Deno.Command('node', { args: ['--version'] }).output();
    assert(decoder.decode(version.stdout).startsWith('v24.'), 'Use Node 24 on PATH');
  }
  const contents = await Array.fromAsync(Deno.readDir(deploy), (e) => e.name);
  assertEquals(contents, [
    mode === 'binary' ? (Deno.build.os === 'windows' ? 'web.exe' : 'web') : '.output',
  ]);
  const child = new Deno.Command(executable, {
    args,
    cwd: deploy,
    clearEnv: true,
    env: {
      PORT: String(number),
      HOST: host,
      MODE: 'production',
      HOME: deploy,
      TMPDIR: deploy,
      TEMP: deploy,
      TMP: deploy,
      DENO_DIR: join(deploy, '.cache'),
      NETSCRIPT_CORS_ORIGINS: allowed,
      OTEL_SERVICE_NAME: 'standalone-web',
      ...(split ? { services__orders__http__0: split } : {}),
    },
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const logs = child.output();
  let exited = false;
  child.status.then(() => exited = true);
  let passed = false;
  try {
    const health = await waitReady(origin + '/health', () => exited);
    assertEquals(health.status, 200);
    const payload = await health.json();
    assertEquals(payload.status, 'healthy', JSON.stringify(payload));
    assertEquals(payload.app, 'web');
    assertEquals(
      payload.resources.map((
        x: { name: string; kind: string; state: string },
      ) => [x.name, x.kind, x.state]),
      [['web', 'Web', 'healthy'], ['orders', 'Service', 'healthy']],
    );
    const response = await fetch(origin + '/');
    const html = await response.text();
    assertEquals(response.status, 200, html.slice(-500));
    assertStringIncludes(html, '<!DOCTYPE html>');
    assertStringIncludes(html, 'Seed Order');
    assertStringIncludes(html, asset);
    const file = await fetch(origin + '/' + asset);
    assertEquals(file.status, 200);
    assertEquals(new Uint8Array(await file.arrayBuffer()), bytes);
    const license = await fetch(origin + '/THIRD_PARTY_NOTICES.txt');
    assertEquals(license.status, 200);
    assertEquals(await license.text(), notices);
    const rpcHeaders = { 'X-NetScript-RPC-Protocol': 'orpc-v2' };
    if (split) {
      const missing = await fetch(origin + '/api/rpc/v1/orders/list', {
        method: 'POST',
        headers: rpcHeaders,
        body: '{}',
      });
      await missing.body?.cancel();
      assertEquals(missing.status, 404, 'Split did not opt into public mounts');
      passed = true;
      return;
    }
    for (
      const [prefix, rpc] of [['/api/rpc/v1/orders', true], [
        '/api/orders/v1/orders',
        false,
      ]] as const
    ) {
      const input = { limit: 1, offset: 0 };
      const result = await fetch(origin + prefix + '/list', {
        method: 'POST',
        headers: {
          origin: allowed,
          'content-type': 'application/json',
          ...(rpc ? rpcHeaders : {}),
        },
        body: JSON.stringify(rpc ? { json: input } : input),
      });
      const text = await result.text();
      assertEquals(result.status, 200, prefix + ' ' + text.slice(0, 500));
      assertEquals(result.headers.get('access-control-allow-origin'), allowed);
      const body = JSON.parse(text);
      const records = rpc ? body.json : body;
      assertEquals(records.total, 40);
      assertEquals(records.items.length, 1);
    }
    const oversized = await fetch(origin + '/api/rpc/v1/orders/list', {
      method: 'POST',
      headers: { ...rpcHeaders, 'content-type': 'application/json' },
      body: new Uint8Array(1024 * 1024 + 1),
    });
    const rejected = await oversized.json();
    assertEquals(oversized.status, 413);
    assertEquals(rejected.error, 'PAYLOAD_TOO_LARGE');
    assertEquals(rejected.maxBytes, 1024 * 1024);
    const denied = await fetch(origin + '/api/rpc/v1/orders/list', {
      method: 'OPTIONS',
      headers: { origin: 'https://not-allowed.example', 'access-control-request-method': 'POST' },
    });
    await denied.body?.cancel();
    assertEquals(denied.headers.get('access-control-allow-origin'), null);
    passed = true;
  } finally {
    if (!exited) child.kill('SIGTERM');
    const timeout = setTimeout(() => {
      if (!exited) child.kill('SIGKILL');
    }, 10000);
    try {
      const out = await logs;
      const log = decoder.decode(out.stdout) + decoder.decode(out.stderr);
      if (!passed) console.error(log.slice(-4000));
      assertEquals(out.code, 0, log.slice(-4000));
      if (passed) {
        assertStringIncludes(log, 'Listening on: ' + origin);
        assertEquals(
          log.split('Started service shutdown completed').length - 1,
          split ? 0 : 1,
          log.slice(-2000),
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function withSplitService(
  root: string,
  deploy: string,
  check: (url: string) => Promise<void>,
) {
  const server = join(deploy, '.output/server');
  for await (const file of walk(server, { includeDirs: false, exts: ['.mjs'] })) {
    const code = await Deno.readTextFile(file.path);
    for (
      const marker of [
        'createServicePreset',
        'class Hono',
        'class HonoBase',
        'Started service shutdown completed',
      ]
    ) {
      assert(!code.includes(marker), `Split output imported ${marker} through ${file.name}`);
    }
  }
  const number = port();
  const origin = 'http://' + host + ':' + number;
  const service = new Deno.Command(Deno.execPath(), {
    cwd: join(root, 'services/orders'),
    args: ['run', '--frozen', '-A', '--unstable-kv', 'src/main.ts'],
    env: { HOST: host, PORT: String(number) },
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  let exited = false;
  service.status.then(() => exited = true);
  const logs = service.output();
  try {
    const response = await waitReady(origin + '/health', () => exited);
    await response.body?.cancel();
    assertEquals(response.status, 200);
    await check(origin);
  } finally {
    if (!exited) service.kill('SIGTERM');
    const timeout = setTimeout(() => {
      if (!exited) service.kill('SIGKILL');
    }, 10000);
    try {
      const out = await logs;
      assertEquals(out.code, 0, decoder.decode(out.stderr).slice(-1500));
      assertStringIncludes(
        decoder.decode(out.stdout) + decoder.decode(out.stderr),
        'Service shutdown completed',
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** Build one generated application and start only the deployed artifact in an empty directory. */
export async function standalone(mode: Target, split = false): Promise<void> {
  const parent = join(repo, '.llm/tmp');
  await Deno.mkdir(parent, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: parent, prefix: 'standalone-' + mode + '-' });
  const deploy = await Deno.makeTempDir({ prefix: 'netscript-production-' });
  try {
    // An ancestor package or module tree can make a broken deployment look self-contained.
    for (let parent = dirname(deploy);; parent = dirname(parent)) {
      for (const name of ['node_modules', 'package.json', 'deno.json', 'deno.jsonc']) {
        try {
          await Deno.lstat(join(parent, name));
          throw new Error('Use an isolated TMPDIR without ancestor ' + join(parent, name));
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
        }
      }
      if (parent === dirname(parent)) break;
    }
    const location = relative(repo, deploy);
    assert(location.startsWith('..') || isAbsolute(location));
    const data = await build(dir, deploy, mode, split);
    if (split) {
      await withSplitService(data.root, deploy, (url) => exercise(deploy, mode, data, url));
    } else {
      await Deno.remove(dir, { recursive: true });
      await exercise(deploy, mode, data);
    }
  } finally {
    await Deno.remove(deploy, { recursive: true });
    await Deno.remove(dir, { recursive: true }).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }
}
