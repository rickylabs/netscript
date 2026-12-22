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
  npmPackages: Record<
    string,
    { name: string; localPath?: string; dependencies?: string[] }
  >;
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
    // Ignore packages without a readable local package.json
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
    if (subpath !== './effect') {
      assertFalse(
        record.name === 'effect' || record.name.startsWith('@effect/'),
        `effect leaked into ${subpath}: ${id}`,
      );
    }
    if (subpath !== './realtime') {
      assertFalse(
        record.name === 'drizzle-pulse' || record.name === '@drizzle-team/minipg',
        `realtime npm dependency leaked into ${subpath}: ${id}`,
      );
    }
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

Deno.test('all seven entrypoints obey Doctrine 05 layering and isolate Effect, realtime, testing, and drizzle-kit', async () => {
  const sources = new Set<string>();

  for (const [subpath, relPath] of Object.entries<string>(manifest.exports)) {
    const mods = await graph(new URL(relPath, pkg), subpath);

    if (subpath === './effect') {
      assert(mods.some((m) => m.npmPackage?.startsWith('effect@')));
      assert(mods.some((m) => m.npmPackage?.startsWith('@effect/sql-pg@')));
    } else {
      assertFalse(
        mods.some((m) =>
          m.npmPackage?.startsWith('effect@') || m.npmPackage?.startsWith('@effect/')
        ),
        `effect leaked into ${subpath}`,
      );
    }

    if (subpath === './realtime') {
      assert(mods.some((m) => m.npmPackage?.startsWith('drizzle-pulse@')));
    } else {
      assertFalse(
        mods.some((m) =>
          m.npmPackage?.startsWith('drizzle-pulse@') ||
          m.npmPackage?.startsWith('@drizzle-team/minipg@') ||
          m.specifier.includes('/packages/kv/')
        ),
        `realtime dependency leaked into ${subpath}`,
      );
    }

    assertFalse(
      mods.some((m) => m.npmPackage?.startsWith('drizzle-kit@')),
      `drizzle-kit leaked into ${subpath}`,
    );

    for (const mod of mods) {
      if (!mod.specifier.startsWith(src)) continue;
      const relative = mod.specifier.slice(src.length);
      sources.add(relative);

      if (subpath !== './testing') {
        assertFalse(relative.startsWith('testing/'), `src/testing leaked into ${subpath}`);
      }
      if (subpath !== './effect') {
        assertFalse(relative.startsWith('effect/'), `src/effect leaked into ${subpath}`);
      }
      if (subpath !== './realtime') {
        assertFalse(relative.startsWith('realtime/'), `src/realtime leaked into ${subpath}`);
      }

      for (const edge of mod.dependencies ?? []) {
        for (const dep of [edge.code, edge.type]) {
          if (!dep) continue;
          const dest = dep.specifier;

          // 1. src/domain/: ONLY src/domain/, @netscript/database/contracts, @netscript/database/connection-strings/postgres
          if (relative.startsWith('domain/')) {
            assertFalse(
              dest.startsWith('npm:') || dest.startsWith('node:') || dest.includes('/adapters/') ||
                dest.includes('/application/') || dest.includes('/ports/'),
              `src/domain violation in ${relative} -> ${dest}`,
            );
          }

          // 2. src/ports/: ONLY domain/, ports/, @netscript/database/*, @netscript/database-drizzle/*
          if (relative.startsWith('ports/')) {
            assertFalse(
              dest.includes('/adapters/') || dest.includes('/application/') ||
                dest.includes('/effect/') || dest.includes('/testing/'),
              `src/ports violation in ${relative} -> ${dest}`,
            );
          }

          // 3. src/application/: ZERO src/adapters/, ZERO npm:*
          if (relative.startsWith('application/')) {
            assertFalse(
              dest.includes('/adapters/') || dest.startsWith('npm:'),
              `src/application violation in ${relative} -> ${dest}`,
            );
          }

          // 4. src/adapters/: NEVER src/application/ or effect
          if (relative.startsWith('adapters/')) {
            assertFalse(
              dest.startsWith(src + 'application/') || dest.includes('effect'),
              `src/adapters violation in ${relative} -> ${dest}`,
            );
          }

          // 5. src/extensions/: ZERO drizzle-orm/postgres, effect, node:*
          if (relative.startsWith('extensions/')) {
            assertFalse(
              dest.includes('drizzle-orm/postgres') || dest.includes('effect') ||
                dest.startsWith('node:'),
              `src/extensions violation in ${relative} -> ${dest}`,
            );
          }

          // 6. src/rls/: ZERO effect, ZERO drizzle-orm/postgres pool
          if (relative.startsWith('rls/')) {
            assertFalse(
              dest.includes('effect') || dest.includes('drizzle-orm/postgres'),
              `src/rls violation in ${relative} -> ${dest}`,
            );
          }

          // 7. src/realtime/: ZERO effect, ZERO testing, ZERO drizzle-kit
          if (relative.startsWith('realtime/')) {
            assertFalse(
              dest.includes('/effect/') || dest.includes('/testing/') ||
                dest.includes('drizzle-kit'),
              `src/realtime violation in ${relative} -> ${dest}`,
            );
          }
        }
      }
    }
  }

  for (
    const expected of [
      'adapters/postgres-pool.ts',
      'adapters/guarded-connection.ts',
      'adapters/migration-store.ts',
      'adapters/audit-sink.ts',
      'effect/runtime.ts',
      'realtime/mod.ts',
      'realtime/embedded.ts',
      'realtime/cdc-port.ts',
      'realtime/materialized-view.ts',
      'testing/database.ts',
    ]
  ) {
    assert(sources.has(expected), `missing expected module in graph: ${expected}`);
  }
});
