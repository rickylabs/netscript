import { assert, assertEquals, assertFalse } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { emitDto } from '../src/control-plane/emit-dto.ts';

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
const databaseContracts = new URL('../database/src/contracts/', pkg).href;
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

async function graph(entry: URL) {
  const command = await new Deno.Command(Deno.execPath(), {
    cwd: root,
    args: ['info', '--json', '--frozen', entry.href],
  }).output();
  assert(command.success, new TextDecoder().decode(command.stderr));
  const data: Graph = JSON.parse(new TextDecoder().decode(command.stdout));
  const modules = new Map(data.modules.map((m) => [m.specifier, m]));
  const seen = new Set<string>(), npm = new Set<string>();
  function visitNpm(id: string) {
    if (npm.has(id)) return;
    npm.add(id);
    const record = data.npmPackages[id];
    assert(record, id);
    assertFalse(record.name === 'effect' || record.name.startsWith('@effect/'), id);
    if (record.name === 'drizzle-kit') assertEquals(entry.href, src + 'control-plane/mod.ts');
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

/** Entries for tools. They read files, so an application or a browser does not import them. */
const NODE_ENTRIES: readonly string[] = ['./control-plane', './prisma-source'];

Deno.test('every entry resolves, with lazy Kit in the control plane and Node in the tool entries', async () => {
  const sources = new Set<string>();
  for (const [name, path] of Object.entries<string>(manifest.exports)) {
    const mods = await graph(new URL(path, pkg));
    const kit = mods.filter((m) => m.npmPackage?.startsWith('drizzle-kit@'));
    assertEquals(kit.length, name === './control-plane' ? 1 : 0);
    assertEquals(mods.some((m) => m.kind === 'node'), NODE_ENTRIES.includes(name), name);
    if (name === './prisma-source') {
      const external = mods.filter((m) => m.kind === 'npm').map((m) => m.npmPackage ?? '');
      assert(external.every((id) => id.startsWith('@babel/parser@')), external.join());
      assert(mods.every((m) => m.kind !== 'esm' || m.specifier.startsWith(src + 'prisma-source/')));
    }
    if (['./hooks', './migrations'].includes(name)) {
      assert(mods.every((m) => m.kind === 'esm' && m.specifier.startsWith('file:')));
    }
    if (name === '.') {
      assert(
        mods.every((m) =>
          m.specifier.startsWith(pkg.href) || m.specifier.startsWith(databaseContracts) ||
          m.npmPackage?.startsWith('drizzle-orm@')
        ),
      );
    }
    for (const mod of mods) {
      if (!mod.specifier.startsWith(src)) continue;
      const relative = mod.specifier.slice(src.length);
      sources.add(relative);
      assertFalse(relative.startsWith('testing/'));
      for (const edge of mod.dependencies ?? []) {
        if (edge.specifier === 'drizzle-kit/cli') {
          assertEquals(relative, 'adapters/drizzle-kit.ts');
          assert(edge.isDynamic);
        }
        for (const dep of [edge.code, edge.type]) {
          if (!dep) continue;
          const dest = dep.specifier;
          if (relative.startsWith('domain/')) assert(dest.startsWith(src + 'domain/'), relative);
          if (relative.startsWith('ports/')) {
            assert(dest.startsWith(src + 'domain/') || dest.startsWith(src + 'ports/'), relative);
          }
          if (relative.startsWith('application/')) {
            assertFalse(dest.includes('/adapters/') || dest.startsWith('npm:'), relative);
          }
          if (relative.startsWith('adapters/')) {
            assertFalse(dest.startsWith(src + 'application/'), relative);
          }
          if (dest.startsWith(src + 'adapters/')) {
            assert(
              ['define-db-space.ts', 'control-plane/run-kit.ts', 'telemetry/instrument.ts']
                .includes(relative),
              relative,
            );
          }
        }
      }
    }
  }
  for (
    const path of [
      'adapters/drizzle-kit.ts',
      'adapters/drizzle-telemetry.ts',
      'adapters/drizzle-schema.ts',
    ]
  ) assert(sources.has(path));
});

Deno.test('the DTO emitter and its generated output resolve only local data and Zod', async () => {
  const emitter = new URL('src/control-plane/emit-dto.ts', pkg);
  const cwd = await Deno.makeTempDir();
  try {
    const source = emitDto('ItemSchema', {
      id: { kind: 'uuid' },
      amount: { kind: 'decimal', precision: 8, scale: 2 },
    });
    assertEquals(source.match(/^import .*$/gm), ["import { z } from 'zod';"]);
    const dto = join(cwd, 'dto.ts');
    await Deno.writeTextFile(dto, source);
    for (const entry of [emitter, pathToFileURL(dto)]) {
      const mods = await graph(entry);
      const files = mods.filter((m) => m.kind === 'esm').map((m) => m.specifier);
      assertEquals(
        new Set(files),
        new Set(entry === emitter ? [emitter.href, src + 'dto/wire.ts'] : [entry.href]),
      );
      const external = mods.filter((m) => m.kind !== 'esm');
      assertEquals(external.length, 1);
      assert(external[0].npmPackage?.startsWith('zod@'));
    }
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});
