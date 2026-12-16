import { fromFileUrl, join } from '@std/path';
import { DEFAULT_BUNDLE_EXTERNAL } from '../../../constants/windows.ts';
import {
  denoGraphCommand,
  inspectGraph,
  localPath,
  type ServiceGraph,
  stageImports,
} from './service-graph.ts';

interface LockedGraph {
  version: string;
  specifiers?: Record<string, string>;
  npm?: Record<string, { integrity: string }>;
  jsr?: Record<string, { integrity: string; dependencies?: string[] }>;
  remote?: Record<string, string>;
}

export interface ServiceConfig {
  minimumDependencyAge?: unknown;
  compilerOptions?: Record<string, unknown>;
  unstable?: string[];
  lock?: boolean | string | { path?: string };
}

/** Project only reachable packages and their exact peer identities into the disposable lock. */
function projectLock(source: LockedGraph, graph: ServiceGraph) {
  const specifiers: Record<string, string> = Object.create(null);
  const npm: NonNullable<LockedGraph['npm']> = Object.create(null);
  const jsr: NonNullable<LockedGraph['jsr']> = Object.create(null);
  const externals: Record<string, string> = Object.create(null);
  // Bundle oRPC and the JS PostgreSQL driver so unused exports can be removed.
  // Keep pg external when an application needs the optional native driver.
  const nativePg = Array.from(graph.npm.values()).some((pkg) => pkg.name === 'pg-native');
  for (const [id, { name, version }] of graph.npm) {
    const locked = source.npm?.[id];
    if (!locked?.integrity) throw new Error(`Missing locked npm integrity for ${id}`);
    npm[id] = locked;
    const key = `npm:${name}@${version}`;
    const resolution = id.slice(name.length + 1);
    if (specifiers[key] && specifiers[key] !== resolution) {
      throw new Error(`Ambiguous npm peer resolution for ${key}`);
    }
    specifiers[key] = resolution;
    if (name === '@orpc/server' || name === '@orpc/contract' || (name === 'pg' && !nativePg)) {
      continue;
    }
    if (DEFAULT_BUNDLE_EXTERNAL.some((pkg) => pkg === name)) {
      if (externals[name] && externals[name] !== key) {
        throw new Error(`Ambiguous external resolution for ${name}`);
      }
      externals[name] = key;
    }
  }
  for (const remote of graph.remotes) {
    const match = /^https:\/\/jsr.io\/(@[^/]+\/[^/]+)\/([^/]+)\//.exec(remote);
    if (!match) continue;
    const id = match[1] + '@' + match[2];
    const locked = source.jsr?.[id];
    if (!locked?.integrity) throw new Error(`Missing locked JSR integrity for ${id}`);
    jsr[id] = locked;
    specifiers['jsr:' + id] = match[2];
  }
  for (const [key, resolution] of Object.entries(source.specifiers ?? {})) {
    const id = key.slice(4, key.lastIndexOf('@') + 1) + resolution;
    if (key.startsWith('npm:') ? npm[id] : key.startsWith('jsr:') && jsr[id]) {
      specifiers[key] = resolution;
    }
  }
  // A package may declare dependencies used exclusively by another entrypoint.
  // Keep just the references whose targets survived the module projection.
  for (const [id, pkg] of Object.entries(jsr)) {
    if (pkg.dependencies) {
      jsr[id] = {
        ...pkg,
        dependencies: pkg.dependencies.filter((key) => Object.hasOwn(specifiers, key)),
      };
    }
  }
  const remote = Object.fromEntries(
    Object.entries(source.remote ?? {}).filter(([url]) => graph.remotes.has(url)),
  );
  return { externals, lock: { version: source.version, specifiers, npm, jsr, remote } };
}

// Frozen deno info checks JSR and remote hashes, including subpath imports.
// For cached npm packages Deno may trust the seeded lock. Derive their hashes
// separately from cached registry metadata without adopting its resolutions.
async function verifyCachedNpm(graph: ServiceGraph, lock: LockedGraph, config: ServiceConfig) {
  const npm = new Map<string, string>();
  for (const [id, { name, version }] of graph.npm) {
    npm.set(id, name + '@' + version);
  }
  if (!npm.size) return;
  const packages = [...new Set(npm.values())].map((id) => 'npm:' + id);
  const dir = await Deno.makeTempDir({ prefix: 'netscript-integrity-' });
  try {
    await Deno.writeTextFile(
      join(dir, 'deno.json'),
      JSON.stringify({
        nodeModulesDir: 'none',
        minimumDependencyAge: config.minimumDependencyAge,
        imports: Object.fromEntries(packages.map((value, i) => ['package-' + i, value])),
      }),
    );
    await denoGraphCommand(dir, [
      'install',
      '--lockfile-only',
      '--cached-only',
      '--no-check',
      '--lock=deno.lock',
    ]);
    const verified: LockedGraph = JSON.parse(await Deno.readTextFile(join(dir, 'deno.lock')));
    const hashes = new Map(
      Object.entries(verified.npm ?? {}).map(([id, pkg]) => {
        // Tarball integrity belongs to the exact version, independently of the
        // consuming peer set. The compiled graph below still checks full IDs.
        const versioned = /^((?:@[^/]+\/)?[^@]+@[^_]+)/.exec(id)?.[1];
        if (!versioned) throw new Error('Invalid npm package ID in cache lock');
        return [versioned, pkg.integrity];
      }),
    );
    for (const [id, versioned] of npm) {
      if (hashes.get(versioned) !== lock.npm?.[id].integrity) {
        throw new Error(`Changed or missing locked integrity for npm:${id}`);
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

function checkIntegrity(source: LockedGraph, staged: LockedGraph, graph: ServiceGraph): void {
  for (const kind of ['npm', 'jsr'] as const) {
    for (const [id, pkg] of Object.entries(staged[kind] ?? {})) {
      if (!pkg.integrity || pkg.integrity !== source[kind]?.[id]?.integrity) {
        throw new Error(`Changed or missing locked integrity for ${kind}:${id}`);
      }
      if (kind === 'npm' && !graph.npm.has(id)) throw new Error(`Unexpected npm resolution: ${id}`);
    }
  }
  for (const id of graph.npm.keys()) {
    if (!staged.npm?.[id]) throw new Error(`Missing locked npm resolution: ${id}`);
  }
  for (const [url, integrity] of Object.entries(staged.remote ?? {})) {
    if (!integrity || source.remote?.[url] !== integrity) {
      throw new Error('Remote integrity changed');
    }
  }
  for (const [key, version] of Object.entries(staged.specifiers ?? {})) {
    const locked = source.specifiers?.[key];
    if (locked && locked !== version) throw new Error(`Changed resolution for ${key}`);
  }
}

/** Let Deno encode the reachable lock. Only this disposable metadata pass may write a lock. */
export async function prepareServiceLock(
  dir: string,
  entry: string,
  config: ServiceConfig,
  sourceLock: string,
  graph: ServiceGraph,
): Promise<{ externals: Record<string, string>; runtimeConfig: string }> {
  const source: LockedGraph = JSON.parse(sourceLock);
  if (source.version !== '5') throw new Error('Use Deno 2.9 to generate a version 5 lockfile');
  const { externals, lock: initial } = projectLock(source, graph);
  await verifyCachedNpm(graph, initial, config);
  const lock = join(dir, 'deno.lock');
  const entries = [entry, ...graph.workers];
  // Local-only graphs produce no install delta. Keep an explicit empty frozen lock.
  await Deno.writeTextFile(lock, JSON.stringify(initial));
  const runtimeConfig = {
    nodeModulesDir: 'none',
    minimumDependencyAge: config.minimumDependencyAge,
    compilerOptions: config.compilerOptions,
    unstable: config.unstable?.filter((name) => name !== 'net'),
    lock: { path: 'deno.lock', frozen: true },
    imports: externals,
  };
  const buildConfig = { ...runtimeConfig, scopes: graph.scopes };
  await Deno.writeTextFile(join(dir, 'deno.json'), JSON.stringify(buildConfig));
  await Deno.writeTextFile(join(dir, 'package.json'), JSON.stringify({ private: true }));
  await denoGraphCommand(dir, [
    'install',
    '--lockfile-only',
    '--cached-only',
    '--no-check',
    '--unstable-raw-imports',
    '--frozen=false',
    '--lock=deno.lock',
    '--entrypoint',
    ...entries.map((file) => './' + file),
  ]);
  const staged: LockedGraph = JSON.parse(await Deno.readTextFile(lock));
  checkIntegrity(source, staged, graph);
  const files = new Set<string>();
  const remotes = new Set<string>();
  for (const file of entries) {
    const info = await inspectGraph(dir, file, 'deno.json', lock);
    for (const mod of info.modules) {
      if (mod.error) throw new Error(mod.error);
      if (mod.specifier.startsWith('file:')) {
        const path = localPath(dir, fromFileUrl(mod.specifier));
        const expected = graph.scopes['./' + path] ?? {};
        const actual = stageImports(dir, mod, info);
        if (
          Object.keys(actual).length !== Object.keys(expected).length ||
          Object.entries(actual).some(([key, url]) => expected[key] !== url)
        ) {
          throw new Error(`Changed import resolution in ${path}`);
        }
        files.add(path);
      }
      if (/^https?:/.test(mod.specifier)) remotes.add(mod.specifier);
    }
    for (const [id, original] of graph.npm) {
      const actual = info.npmPackages?.[id];
      if (
        !actual || actual.dependencies.toSorted().join() !== original.dependencies.toSorted().join()
      ) {
        throw new Error(`Changed npm peer or transitive resolution for ${id}`);
      }
    }
  }
  if (files.size !== graph.files.size || !files.isSubsetOf(graph.files)) {
    throw new Error('The isolated graph changed a local module resolution');
  }
  if (remotes.size !== graph.remotes.size || !remotes.isSubsetOf(graph.remotes)) {
    throw new Error('The isolated graph changed a JSR or remote resolution');
  }
  // Once the entry and workers are bundled, their original TypeScript import
  // scopes are dead weight. Only change the workspace roots in the runtime
  // lock. Keep every verified resolution and hash for the frozen compiler.
  const configPath = await Deno.makeTempFile({ dir, suffix: '.json' });
  const dependencies = Object.values(externals).sort();
  const workspace = dependencies.length ? { dependencies } : undefined;
  await Deno.writeTextFile(configPath + '.lock', JSON.stringify({ ...staged, workspace }));
  await Deno.writeTextFile(
    configPath,
    JSON.stringify({
      ...runtimeConfig,
      lock: { path: configPath + '.lock', frozen: true },
    }),
  );
  return { externals, runtimeConfig: configPath };
}
