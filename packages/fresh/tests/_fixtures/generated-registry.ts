import { assert, assertEquals } from '@std/assert';
import { basename, fromFileUrl, join } from '@std/path';

interface Package {
  version: string;
  base: string;
  exports: Record<string, string>;
  imports: Record<string, string>;
}

interface Registry {
  env: Record<string, string>;
  verify(): void;
  close(): Promise<void>;
}

const packed: Record<string, string[]> = {
  fresh: ['./defer/island', './navigation', './server', './vite'],
  'fresh-runtime': ['.', './runtime', './vite'],
};

/** A package with one generated stylesheet module, a component and an island. */
export const stylesheetPackage: string = fromFileUrl(
  new URL('../fixtures/stylesheet-package', import.meta.url),
);

async function read(file: string) {
  return JSON.parse(await Deno.readTextFile(file));
}

async function unpack(source: string, base: string) {
  await Deno.mkdir(base, { recursive: true });
  const archive = base + '.tgz';
  for (
    const [bin, ...args] of [
      [Deno.execPath(), 'pack', '--allow-dirty', '--output', archive],
      ['tar', '-xzf', archive, '--strip-components=1', '-C', base],
    ]
  ) {
    const result = await new Deno.Command(bin, { args, cwd: source }).output();
    assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  }
  return await read(join(base, 'package.json'));
}

// JSR publishes workspace imports with their package mappings. Deno pack
// preserves bare specifiers in JavaScript. Scope those imports to the registry
// URL of each package so the generated app retains its own public JSR graph.
async function packages(repository: string, dir: string) {
  const { catalog } = await read(join(repository, 'deno.json'));
  const entries = new Map<string, Package>();
  const sources = [stylesheetPackage];
  for await (const entry of Deno.readDir(join(repository, 'packages'))) {
    if (!entry.isDirectory || entry.name.startsWith('.')) continue;
    sources.push(join(repository, 'packages', entry.name));
  }
  for (const source of sources) {
    const directory = basename(source);
    const config = await read(join(source, 'deno.json'));
    const imports: Record<string, string> = {};
    for (const [key, target] of Object.entries<string>(config.imports ?? {})) {
      imports[key] = target === 'catalog:' ? 'npm:' + key + '@' + catalog[key] : target;
    }
    try {
      const { dependencies } = await read(join(source, 'package.json'));
      for (const [key, target] of Object.entries<string>(dependencies ?? {})) {
        imports[key] ??= 'npm:' + key + '@' + (target === 'catalog:' ? catalog[key] : target);
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    let base = source;
    let exports = typeof config.exports === 'string' ? { '.': config.exports } : config.exports;
    if (Object.hasOwn(packed, directory)) {
      base = join(dir, 'registry', directory);
      const pkg = await unpack(source, base);
      assertEquals(pkg.name, config.name);
      assertEquals(pkg.version, config.version);
      exports = Object.fromEntries(
        Object.entries<{ import: string }>(pkg.exports).map(([key, value]) => [key, value.import]),
      );
      assertEquals(Object.keys(exports).sort(), Object.keys(config.exports).sort());
    }
    entries.set(config.name, { version: config.version, base, imports, exports });
  }
  return entries;
}

async function release({ base, exports }: Package) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const manifest: Record<string, object> = {};
  async function add(path: string) {
    for await (const entry of Deno.readDir(join(base, path))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const key = path + '/' + entry.name;
      if (entry.isDirectory) await add(key);
      if (!entry.isFile || !/\.(?:[cm]?[jt]sx?|json|md|css)$/.test(key)) continue;
      const bytes = await Deno.readFile(join(base, key));
      files.set(key, bytes);
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      manifest[key] = { size: bytes.length, checksum: 'sha256-' + new Uint8Array(hash).toHex() };
    }
  }
  await add('');
  return { files, metadata: { manifest, exports } };
}

function serve(file: string, files: Map<string, Uint8Array<ArrayBuffer>>) {
  const bytes = files.get(file);
  if (!bytes) return new Response(null, { status: 404 });
  const type = file.endsWith('.js')
    ? 'application/javascript'
    : file.endsWith('.tsx')
    ? 'text/tsx'
    : file.endsWith('.json')
    ? 'application/json'
    : 'application/typescript';
  const headers = new Headers({ 'content-type': type });
  const types = file.replace(/\.js$/, '.d.ts');
  if (file.endsWith('.js') && files.has(types)) {
    headers.set('x-typescript-types', './' + types.split('/').at(-1));
  }
  return new Response(bytes, { headers });
}

/** Serve both untouched Fresh archives and their workspace siblings before publication. */
export async function startRegistry(
  repository: string,
  dir: string,
  root: string,
): Promise<Registry> {
  const entries = await packages(repository, dir);
  const lock = await read(join(root, 'deno.lock'));
  const external = new Set(Object.keys(lock.jsr).map((key) => key.slice(0, key.lastIndexOf('@'))));
  const prefix = '/jsr/' + crypto.randomUUID();
  const requests = new Set<string>();
  const manifests = new Map<string, ReturnType<typeof release>>();
  const registry = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen() {} },
    async (request) => {
      const url = new URL(request.url);
      if (request.method !== 'GET' || !url.pathname.startsWith(prefix + '/')) {
        return new Response(null, { status: 404 });
      }
      const path = url.pathname.slice(prefix.length);
      const match = /^\/(@[^/]+\/[^/]+)\/(.+)$/.exec(path);
      if (!match) return new Response(null, { status: 404 });
      const [, name, key] = match;
      const pkg = entries.get(name);
      if (!pkg) {
        // Only locked third parties can leave loopback. An absent NetScript
        // module must fail here, even after the same version has been published.
        if (name.startsWith('@netscript/') || !external.has(name)) {
          return new Response(null, { status: 404 });
        }
        return await fetch('https://jsr.io' + path, {
          signal: AbortSignal.timeout(30000),
          redirect: 'error',
        });
      }
      requests.add(path);
      const { version } = pkg;
      if (key === 'meta.json') {
        return Response.json({
          scope: 'netscript',
          name: name.split('/')[1],
          latest: version,
          versions: { [version]: {} },
        });
      }
      if (!manifests.has(name)) manifests.set(name, release(pkg));
      const { metadata, files } = await manifests.get(name)!;
      if (key === version + '_meta.json') return Response.json(metadata);
      if (!key.startsWith(version + '/')) return new Response(null, { status: 404 });
      return serve(key.slice(version.length), files);
    },
  );

  const origin = 'http://127.0.0.1:' + registry.addr.port;
  const JSR_URL = origin + prefix;
  try {
    const file = join(root, 'deno.json');
    const config = await read(file);
    config.scopes ??= {};
    const siblings = Object.fromEntries(
      [...entries].map(([name, pkg]) => [name, 'jsr:' + name + '@' + pkg.version]),
    );
    for (const [name, pkg] of entries) {
      const scope = JSR_URL + '/' + name + '/' + pkg.version + '/';
      const imports = { ...siblings, ...pkg.imports };
      for (const [key, value] of Object.entries(imports)) {
        if (value.startsWith('.')) imports[key] = new URL(value, scope).href;
      }
      config.scopes[scope] = imports;
    }
    await Deno.writeTextFile(file, JSON.stringify(config));
    return {
      env: { JSR_URL, DENO_NO_UPDATE_CHECK: '1' },
      verify() {
        for (const [name, keys] of Object.entries(packed)) {
          const id = '@netscript/' + name;
          const pkg = entries.get(id)!;
          const prefix = '/' + id + '/' + pkg.version;
          assert(requests.has(prefix + '_meta.json'), id);
          for (const key of keys) {
            const file = prefix + pkg.exports[key].slice(1);
            assert(requests.has(file), file);
            assert(requests.has(file.replace(/\.js$/, '.d.ts')), file + ' declarations');
          }
        }
      },
      close: () => registry.shutdown(),
    };
  } catch (error) {
    await registry.shutdown();
    throw error;
  }
}
