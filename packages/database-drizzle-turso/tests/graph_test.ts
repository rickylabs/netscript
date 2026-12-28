import { assert, assertEquals, assertFalse } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Edge {
  specifier: string;
  isDynamic?: boolean;
  code?: { specifier: string; error?: string };
  type?: { specifier: string; error?: string };
}
interface Graph {
  roots: string[];
  modules: {
    specifier: string;
    kind: string;
    error?: string;
    npmPackage?: string;
    dependencies?: Edge[];
  }[];
  redirects: Record<string, string>;
  npmPackages: Record<string, { name: string; localPath?: string; dependencies?: string[] }>;
}

const pkg = new URL('../', import.meta.url);
const src = new URL('src/', pkg).href;
const root = fileURLToPath(new URL('../../', pkg));
const manifest = JSON.parse(await Deno.readTextFile(new URL('deno.json', pkg)));
const optionalPeersCache = new Map<string, Set<string>>();

function optionalPeers(localPath?: string): Set<string> {
  if (!localPath) return new Set();
  const cached = optionalPeersCache.get(localPath);
  if (cached) return cached;
  const set = new Set<string>();
  try {
    const meta = JSON.parse(Deno.readTextFileSync(join(localPath, 'package.json')))
      .peerDependenciesMeta as Record<string, { optional?: boolean }> | undefined;
    for (const [name, info] of Object.entries(meta ?? {})) {
      if (info?.optional) set.add(name);
    }
  } catch {
    // ignore
  }
  optionalPeersCache.set(localPath, set);
  return set;
}

async function graph(entry: URL, subpath: string) {
  const command = await new Deno.Command(Deno.execPath(), {
    cwd: root,
    args: ['info', '--json', '--frozen', entry.href],
  }).output();
  assert(command.success, new TextDecoder().decode(command.stderr));
  const data: Graph = JSON.parse(new TextDecoder().decode(command.stdout));
  const modules = new Map(data.modules.map((m) => [m.specifier, m]));
  const seen = new Set<string>();
  const npm = new Set<string>();

  function visitNpm(id: string) {
    if (npm.has(id)) return;
    npm.add(id);
    const record = data.npmPackages[id];
    assert(record, id);
    assertFalse(record.name === 'drizzle-kit', `drizzle-kit leaked into ${subpath}: ${id}`);
    assertFalse(
      record.name === 'effect' || record.name.startsWith('@effect/'),
      `effect leaked into ${subpath}: ${id}`,
    );
    assertFalse(
      record.name === '@tursodatabase/database-wasm',
      `WASM Turso package leaked into ${subpath}: ${id}`,
    );
    const opt = optionalPeers(record.localPath);
    for (const sub of record.dependencies ?? []) {
      const subRec = data.npmPackages[sub];
      if (subRec && opt.has(subRec.name)) continue;
      visitNpm(sub);
    }
  }

  function visit(id: string) {
    const resolved = data.redirects[id] ?? id;
    if (seen.has(resolved)) return;
    seen.add(resolved);
    const mod = modules.get(resolved);
    assert(mod, resolved);
    assertFalse('error' in mod, mod.error);
    if (mod.kind === 'npm') {
      assert(mod.npmPackage);
      visitNpm(mod.npmPackage);
    }
    for (const edge of mod.dependencies ?? []) {
      assert(edge.code || edge.type, edge.specifier);
      for (const dep of [edge.code, edge.type]) {
        if (!dep) continue;
        assertFalse('error' in dep, dep.error);
        assert(dep.specifier, edge.specifier);
        visit(dep.specifier);
      }
    }
  }

  assertEquals(data.roots, [entry.href]);
  visit(entry.href);
  assertEquals(seen, new Set(modules.keys()));
  return data.modules;
}

Deno.test('all three entrypoints obey Doctrine 05 layering and dynamically isolate Turso native drivers', async () => {
  const sources = new Set<string>();
  for (const [subpath, relPath] of Object.entries<string>(manifest.exports)) {
    const mods = await graph(new URL(relPath, pkg), subpath);
    for (const mod of mods) {
      if (!mod.specifier.startsWith(src)) continue;
      const relative = mod.specifier.slice(src.length);
      sources.add(relative);
      if (subpath !== './testing') {
        assertFalse(relative.startsWith('testing/'), `src/testing leaked into ${subpath}`);
      }
      for (const edge of mod.dependencies ?? []) {
        if (
          edge.specifier === '@tursodatabase/database' ||
          edge.specifier === '@tursodatabase/sync' ||
          edge.specifier === '@tursodatabase/serverless'
        ) {
          assertEquals(relative, 'adapters/turso-driver.ts');
          assert(edge.isDynamic, `${edge.specifier} must stay lazily imported`);
        }
        for (const dep of [edge.code, edge.type]) {
          if (!dep) continue;
          const dest = dep.specifier;
          if (relative.startsWith('domain/')) {
            assertFalse(
              dest.startsWith('npm:') || dest.startsWith('node:') || dest.includes('/adapters/') ||
                dest.includes('/application/') || dest.includes('/ports/'),
              `src/domain violation in ${relative} -> ${dest}`,
            );
          }
          if (relative.startsWith('ports/')) {
            assertFalse(
              dest.includes('/adapters/') || dest.includes('/application/') ||
                dest.includes('/testing/'),
              `src/ports violation in ${relative} -> ${dest}`,
            );
          }
          if (relative.startsWith('application/')) {
            assertFalse(
              dest.includes('/adapters/') || dest.startsWith('npm:'),
              `src/application violation in ${relative} -> ${dest}`,
            );
          }
          if (relative.startsWith('adapters/')) {
            assertFalse(
              dest.startsWith(src + 'application/'),
              `src/adapters violation in ${relative} -> ${dest}`,
            );
          }
        }
      }
    }
  }
  for (
    const expected of [
      'adapters/turso-driver.ts',
      'adapters/guarded-connection.ts',
      'adapters/migration-store.ts',
      'testing/mod.ts',
    ]
  ) {
    assert(sources.has(expected), `missing expected module: ${expected}`);
  }
});
