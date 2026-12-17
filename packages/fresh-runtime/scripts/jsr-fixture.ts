import { assert, assertEquals } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const decoder = new TextDecoder();

async function command(
  cwd: string | URL,
  args: string[],
  env: Record<string, string> = {},
  bin = Deno.execPath(),
) {
  const result = await new Deno.Command(bin, { cwd, args, env }).output();
  assertEquals(result.code, 0, decoder.decode(result.stderr) + decoder.decode(result.stdout));
}

/** Serve checksummed JSR metadata on loopback and retire the registry before Vite runs. */
export async function installJsrConsumer(
  dir: string,
  format: 'source' | 'pack',
): Promise<() => Promise<void>> {
  const config = JSON.parse(await Deno.readTextFile(new URL('deno.json', root)));
  const { catalog } = JSON.parse(await Deno.readTextFile(new URL('../../deno.json', root)));
  const { name, version } = config;
  const npm: Record<string, string> = {};
  for (const [id, dep] of Object.entries<string>(config.imports)) {
    npm[id] = dep === 'catalog:' ? 'npm:' + id + '@' + catalog[id] : dep;
  }
  let base = fileURLToPath(root);
  let exports = config.exports;
  if (format === 'pack') {
    const archive = join(dir, 'runtime.tgz');
    await command(root, ['pack', '--allow-dirty', '--output', archive]);
    await command(dir, ['-xzf', archive], {}, 'tar');
    base = join(dir, 'package');
    const pkg = JSON.parse(await Deno.readTextFile(join(base, 'package.json')));
    exports = Object.fromEntries(
      Object.entries<{ import: string }>(pkg.exports).map(([key, entry]) => [key, entry.import]),
    );
  }
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const manifest: Record<string, object> = {};
  async function add(path: string) {
    const file = join(base, path);
    if ((await Deno.lstat(file)).isDirectory) {
      for await (const entry of Deno.readDir(file)) await add(path + '/' + entry.name);
      return;
    }
    let bytes = await Deno.readFile(file);
    if (format === 'source') {
      // Simulate publish's npm rewrites. This consumer maps only /vite and its own dependencies.
      const code = decoder.decode(bytes).replace(
        /((?:from\s+|import\s+|import\.meta\.resolve\()['"])([^'"]+)(['"])/g,
        (match, start, id, end) => {
          const key = Object.keys(npm).find((k) => id === k || id.startsWith(k + '/'));
          return key ? start + npm[key] + id.slice(key.length) + end : match;
        },
      );
      bytes = new TextEncoder().encode(code);
    }
    files.set(path, bytes);
    manifest[path] = {
      size: bytes.length,
      checksum: 'sha256-' + new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex(),
    };
  }
  await add(exports['.'].slice(1));
  await add('/src');
  await add('/THIRD_PARTY_NOTICES.md');
  const registryPath = '/jsr/' + crypto.randomUUID();
  const prefix = registryPath + '/' + name + '/';
  const requests = new Set<string>();
  const registry = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (request) => {
    const path = new URL(request.url).pathname;
    requests.add(path);
    if (path === prefix + 'meta.json') {
      return Response.json({
        scope: 'netscript',
        name: 'fresh-runtime',
        latest: version,
        versions: { [version]: {} },
      });
    }
    if (path === prefix + version + '_meta.json') return Response.json({ exports, manifest });
    const body = path.startsWith(prefix + version + '/') &&
      files.get(path.slice((prefix + version).length));
    if (!body) return new Response(null, { status: 404 });
    return new Response(body, {
      headers: {
        'content-type': path.endsWith('.ts') ? 'application/typescript' : 'application/javascript',
      },
    });
  });
  const host = '127.0.0.1:' + registry.addr.port;
  const origin = 'http://' + host;
  const env = {
    JSR_URL: origin + registryPath,
    HTTP_PROXY: origin,
    HTTPS_PROXY: origin,
    NO_PROXY: '127.0.0.1',
    DENO_NO_UPDATE_CHECK: '1',
  };
  try {
    await Deno.writeTextFile(
      join(dir, 'deno.json'),
      JSON.stringify({
        // The untouched npm archive uses bare imports. Scope them to its HTTP origin.
        scopes: format === 'pack' ? { [env.JSR_URL + '/']: npm } : undefined,
        imports: {
          vite: npm.vite,
          [name + '/vite']: 'jsr:' + name + '@' + version + '/vite',
          challenge: 'npm:pkce-challenge@5.0.1',
          '@app/': './lib/',
        },
      }),
    );
    await Deno.writeTextFile(
      join(dir, 'build.ts'),
      `
      import {createBuilder} from 'vite';
      import {fresh} from '@netscript/fresh-runtime/vite';
      import 'challenge';
      const builder = await createBuilder({configFile:false, plugins:fresh()});
      await builder.buildApp();
    `,
    );
    // Lock the exact version used by the forbidden client-import test up front.
    // The graph must be valid before Vite can reject a server module.
    await Deno.writeTextFile(
      join(dir, 'server-peer.ts'),
      "import 'npm:preact@11.2.0/compat/server';",
    );
    await command(dir, [
      'install',
      '--entrypoint',
      '--allow-import=' + host,
      'build.ts',
      'server-peer.ts',
    ], env);
    assert(requests.has(prefix + version + '_meta.json'));
    assert(requests.has(prefix + version + exports['./vite'].slice(1)));
  } finally {
    await registry.shutdown();
  }
  return () => command(dir, ['run', '--cached-only', '--frozen', '-A', 'build.ts'], env);
}
