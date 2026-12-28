import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, join } from 'node:path';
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

async function startJsrRegistry(
  dir: string,
  format: 'source' | 'pack',
  extraPackages: Record<string, Record<string, string>> = {},
) {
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
      // Simulate publish's static import rewrites; deno publish leaves import.meta.resolve() bare.
      const code = decoder.decode(bytes).replace(
        /((?:from\s+|import\s+)['"])([^'"]+)(['"])/g,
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

  const extras = new Map<
    string,
    {
      scope: string;
      pkg: string;
      files: Map<string, Uint8Array<ArrayBuffer>>;
      manifest: Record<string, object>;
    }
  >();
  for (const [pkgName, entries] of Object.entries(extraPackages)) {
    const [scope, pkg] = pkgName.slice(1).split('/');
    const pkgFiles = new Map<string, Uint8Array<ArrayBuffer>>();
    const pkgManifest: Record<string, object> = {};
    for (const [path, source] of Object.entries(entries)) {
      const bytes = new TextEncoder().encode(source);
      pkgFiles.set(path, bytes);
      pkgManifest[path] = {
        size: bytes.length,
        checksum: 'sha256-' + new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex(),
      };
    }
    extras.set(pkgName, { scope, pkg, files: pkgFiles, manifest: pkgManifest });
  }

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
    for (const [pkgName, extra] of extras) {
      const extraPrefix = registryPath + '/' + pkgName + '/';
      if (path === extraPrefix + 'meta.json') {
        return Response.json({
          scope: extra.scope,
          name: extra.pkg,
          latest: '1.0.0',
          versions: { '1.0.0': {} },
        });
      }
      if (path === extraPrefix + '1.0.0_meta.json') {
        return Response.json({ exports: { '.': './mod.ts' }, manifest: extra.manifest });
      }
      if (path.startsWith(extraPrefix + '1.0.0/')) {
        const body = extra.files.get(path.slice((extraPrefix + '1.0.0').length));
        if (body) {
          return new Response(body, { headers: { 'content-type': 'application/typescript' } });
        }
      }
    }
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
  return { name, version, exports, npm, prefix, requests, host, env, registry };
}

interface RootLock {
  readonly specifiers?: Readonly<Record<string, string>>;
  readonly npm?: Readonly<Record<string, unknown>>;
}

async function readRootLock(): Promise<RootLock> {
  return JSON.parse(await Deno.readTextFile(new URL('../../deno.lock', root)));
}

/**
 * Seed the offline fixture with the root lock's npm resolution graph before
 * `deno install --entrypoint` runs behind the loopback-only proxy. Otherwise a
 * fresh npm `registry.json` (primed by CI metadata refresh) can select a newer
 * transitive patch version whose tarball is not in the local Deno cache.
 */
async function seedOfflineNpmLock(dir: string, rootLock: RootLock): Promise<void> {
  const specifiers = Object.fromEntries(
    Object.entries(rootLock.specifiers ?? {}).filter(([key]) => key.startsWith('npm:')),
  );
  await Deno.writeTextFile(
    join(dir, 'deno.lock'),
    JSON.stringify({ version: '5', specifiers, npm: rootLock.npm ?? {} }),
  );
}

/** Serve checksummed JSR metadata on loopback and retire the registry before Vite runs. */
export async function installJsrConsumer(
  dir: string,
  format: 'source' | 'pack',
): Promise<() => Promise<void>> {
  const rootLock = await readRootLock();
  const lockedNpm = (pkg: string): string => {
    const id = Object.keys(rootLock.npm ?? {}).find((key) => key.startsWith(pkg + '@'))
      ?.split('_')[0];
    if (!id) throw new Error(`Expected ${pkg} in root deno.lock for offline JSR fixture`);
    return id;
  };
  const challenge = lockedNpm('pkce-challenge');
  const preact = lockedNpm('preact');
  const { name, version, exports, npm, prefix, requests, host, env, registry } =
    await startJsrRegistry(dir, format);
  try {
    await Deno.writeTextFile(
      join(dir, 'deno.json'),
      JSON.stringify({
        // The untouched npm archive uses bare imports. Scope them to its HTTP origin.
        scopes: format === 'pack' ? { [env.JSR_URL + '/']: npm } : undefined,
        imports: {
          vite: npm.vite,
          [name + '/vite']: 'jsr:' + name + '@' + version + '/vite',
          challenge: 'npm:' + challenge,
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
      `import 'npm:${preact}/compat/server';`,
    );
    await seedOfflineNpmLock(dir, rootLock);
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

/** Verify JSR dev resolves framework deps and updates a partial lockfile while build stays frozen. */
export async function verifyJsrDevPartialLock(): Promise<void> {
  const dir = await Deno.makeTempDir();
  const rootLock = await readRootLock();
  const { name, version, npm, host, env, registry } = await startJsrRegistry(dir, 'source', {
    '@fixture/route-dep': { '/mod.ts': "export const extraLabel = 'from-jsr-route-dep';\n" },
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await registry.shutdown();
  };
  try {
    const files: Record<string, string> = {
      'entry.server.ts': `import { App } from '@netscript/fresh-runtime';
        export default new App().use((ctx) => { ctx.state.label = 'middleware'; return ctx.next(); });`,
      'routes/(_islands)/Counter.tsx': `import { useState } from 'preact/hooks';
        export default function Counter({ initial }: { initial: number }) {
          const [n, setN] = useState(initial);
          return <button onClick={() => setN(n + 1)}>Value {n}</button>;
        }`,
      'routes/[id].tsx': `import Counter from './(_islands)/Counter.tsx';
        import { extraLabel } from '@fixture/route-dep';
        import { Head } from '@netscript/fresh-runtime/runtime';
        export default function Page({ state, params }: { state: { label: string }; params: { id: string } }) {
          return <><Head><title>{params.id}</title></Head><p>{state.label}</p>
            <span>{extraLabel}</span><Counter initial={42} /></>;
        }`,
      'deno.json': JSON.stringify({
        imports: {
          vite: npm.vite,
          [name + '/vite']: 'jsr:' + name + '@' + version + '/vite',
          '@fixture/route-dep': 'jsr:@fixture/route-dep@1.0.0',
        },
      }),
      'build.ts': `import { createBuilder } from 'vite';
        import { fresh } from '@netscript/fresh-runtime/vite';
        const builder = await createBuilder({ configFile: false, plugins: fresh() });
        await builder.buildApp();`,
      'dev.ts': `import { createServer } from 'vite';
        import { fresh } from '@netscript/fresh-runtime/vite';
        const server = await createServer({
          configFile: false,
          plugins: fresh(),
          server: { host: '127.0.0.1', port: 0 },
        });
        try {
          await server.listen();
          const address = server.httpServer?.address();
          if (!address || typeof address === 'string') throw new Error('No dev port');
          const response = await fetch('http://127.0.0.1:' + address.port + '/test');
          const html = await response.text();
          if (response.status !== 200) throw new Error('Unexpected status ' + response.status + ': ' + html);
          if (!html.includes('<title>test</title>')) throw new Error('Missing title');
          if (!html.includes('<!--fresh-island:0--><button>Value 42</button>')) throw new Error('Missing island');
          if (!html.includes('from-jsr-route-dep')) throw new Error('Missing route dep');
        } finally {
          await server.close();
        }`,
    };
    for (const [path, contents] of Object.entries(files)) {
      const target = join(dir, path);
      await Deno.mkdir(dirname(target), { recursive: true });
      await Deno.writeTextFile(target, contents);
    }
    // Lock only the Vite config entry (dev.ts), leaving @fixture/route-dep out of deno.lock.
    await seedOfflineNpmLock(dir, rootLock);
    await command(dir, ['install', '--entrypoint', '--allow-import=' + host, 'dev.ts'], env);
    const buildApp = () =>
      command(dir, ['run', '--cached-only', '--frozen', '-A', 'build.ts'], env);
    // Negative control: production build must reject an incomplete lockfile.
    await assertRejects(buildApp, Error, 'lockfile is out of date');
    // Dev serve updates the partial lockfile and resolves @prefresh/vite, nitro/vite, rou3, preact.
    await command(dir, ['run', '-A', 'dev.ts'], env);
    const locked = await Deno.readTextFile(join(dir, 'deno.lock'));
    assertStringIncludes(locked, '@fixture/route-dep@1.0.0');
    // Retire the registry and confirm offline frozen build now passes without mutating deno.lock.
    await close();
    await buildApp();
    assertEquals(await Deno.readTextFile(join(dir, 'deno.lock')), locked);
  } finally {
    await close();
    await Deno.remove(dir, { recursive: true });
  }
}
