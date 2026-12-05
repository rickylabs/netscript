import { dirname, join } from '@std/path';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import {
  collectFrontendPointers,
  type DeclaredFrontendPointer,
  FRONTEND_HANDSHAKE_CACHE_PATH,
  FRONTEND_HANDSHAKE_CACHE_VERSION,
  type FrontendHandshake,
  type FrontendHandshakeCache,
  type FrontendHandshakeCacheEntry,
  type InstalledInstallerManifest,
  parseFrontendHandshakeCache,
  renderFrontendHandshakeCache,
  sameFrontendHandshakes,
} from './frontend-handshake.ts';

/** Outcome of reading one frontend module's handshakes out of process. */
export type FrontendHandshakeProbeResult =
  | { readonly status: 'derived'; readonly handshakes: readonly FrontendHandshake[] }
  | { readonly status: 'failed'; readonly message: string };

/** Read a frontend module's handshakes without executing it in the host process. */
export type ProbeFrontendHandshakes = (
  projectRoot: string,
  moduleSpecifier: string,
) => Promise<FrontendHandshakeProbeResult>;

/** Read every installed `scaffold.plugin.json` copy in a project. */
export type ReadInstalledInstallerManifests = (
  projectRoot: string,
) => Promise<readonly InstalledInstallerManifest[]>;

/** Ports used to generate and inspect the frontend handshake cache. */
export interface FrontendHandshakeDependencies {
  /** Project filesystem. */
  readonly fs: FileSystemPort;
  /** Installed manifest reader. */
  readonly readInstalledManifests: ReadInstalledInstallerManifests;
  /** Out-of-process handshake reader. */
  readonly probe: ProbeFrontendHandshakes;
}

/** Generation failure listing every plugin whose frontend pointer could not be used. */
export class FrontendHandshakeGenerationError extends Error {
  /** Create the error from per-plugin failure lines. */
  constructor(readonly failures: readonly string[]) {
    super(
      `Frontend pointer validation failed for ${failures.length} plugin(s):\n${
        failures.map((failure) => `  - ${failure}`).join('\n')
      }`,
    );
    this.name = 'FrontendHandshakeGenerationError';
  }
}

/** Input for frontend handshake generation. */
export interface FrontendHandshakeGenerationInput {
  /** Project root directory. */
  readonly projectRoot: string;
  /** Report the outcome without writing. */
  readonly dryRun: boolean;
}

/** Result of frontend handshake generation. */
export interface FrontendHandshakeGenerationResult {
  /** Project-relative cache path. */
  readonly path: string;
  /** Plugins whose handshakes were recorded, sorted by name. */
  readonly plugins: readonly string[];
  /** What happened to the cache file. */
  readonly outcome: 'written' | 'unchanged' | 'removed' | 'absent' | 'dry-run';
}

/**
 * Validate every installed frontend pointer and record the handshakes its module declares.
 *
 * A malformed pointer, or a module whose handshakes cannot be read, fails generation and names the
 * plugin. With no frontend pointers installed, no cache file is kept.
 */
export async function generateFrontendHandshakes(
  input: FrontendHandshakeGenerationInput,
  dependencies: FrontendHandshakeDependencies,
): Promise<FrontendHandshakeGenerationResult> {
  const { pointers, problems } = collectFrontendPointers(
    await dependencies.readInstalledManifests(input.projectRoot),
  );
  const failures = problems.map((problem) => `${problem.message} ${problem.issues.join('; ')}`);
  const plugins: Record<string, FrontendHandshakeCacheEntry> = {};
  for (const declared of pointers) {
    const probed = await dependencies.probe(input.projectRoot, declared.moduleSpecifier);
    if (probed.status === 'failed') {
      failures.push(
        `Plugin "${declared.pluginName}" frontend module ${declared.moduleSpecifier}: ${probed.message}`,
      );
      continue;
    }
    plugins[declared.pluginName] = cacheEntry(declared, probed.handshakes);
  }
  if (failures.length > 0) throw new FrontendHandshakeGenerationError(failures);

  const cachePath = join(input.projectRoot, FRONTEND_HANDSHAKE_CACHE_PATH);
  const names = Object.keys(plugins);
  const exists = await dependencies.fs.exists(cachePath);
  const base = { path: FRONTEND_HANDSHAKE_CACHE_PATH, plugins: names } as const;
  if (names.length === 0) {
    if (!exists) return { ...base, outcome: 'absent' };
    if (input.dryRun) return { ...base, outcome: 'dry-run' };
    await dependencies.fs.remove(cachePath);
    return { ...base, outcome: 'removed' };
  }
  const content = renderFrontendHandshakeCache({
    schemaVersion: FRONTEND_HANDSHAKE_CACHE_VERSION,
    plugins,
  });
  if (exists && await dependencies.fs.readFile(cachePath) === content) {
    return { ...base, outcome: 'unchanged' };
  }
  if (input.dryRun) return { ...base, outcome: 'dry-run' };
  await dependencies.fs.createDir(dirname(cachePath));
  await dependencies.fs.writeFile(cachePath, content);
  return { ...base, outcome: 'written' };
}

/** One plugin's frontend handshake state, compared against the generated cache. */
export type FrontendHandshakeFinding =
  | {
    readonly kind: 'current';
    readonly pluginName: string;
    readonly handshakes: readonly FrontendHandshake[];
  }
  | {
    readonly kind: 'drift';
    readonly pluginName: string;
    readonly moduleExport: string;
    readonly cachedExport: string;
    readonly module: readonly FrontendHandshake[];
    readonly cached: readonly FrontendHandshake[];
  }
  | {
    readonly kind: 'not-generated';
    readonly pluginName: string;
    readonly module: readonly FrontendHandshake[];
  }
  | {
    readonly kind: 'orphaned';
    readonly pluginName: string;
    readonly cached: readonly FrontendHandshake[];
  }
  | {
    readonly kind: 'invalid-pointer';
    readonly pluginName: string;
    readonly message: string;
    readonly issues: readonly string[];
  }
  | { readonly kind: 'probe-failed'; readonly pluginName: string; readonly message: string }
  | { readonly kind: 'invalid-cache'; readonly path: string };

/**
 * Compare each installed frontend module's live handshakes with the generated cache.
 *
 * Returns no findings when no plugin declares a frontend pointer and no cache exists.
 */
export async function inspectFrontendHandshakes(
  projectRoot: string,
  dependencies: FrontendHandshakeDependencies,
): Promise<readonly FrontendHandshakeFinding[]> {
  const { pointers, problems } = collectFrontendPointers(
    await dependencies.readInstalledManifests(projectRoot),
  );
  const cachePath = join(projectRoot, FRONTEND_HANDSHAKE_CACHE_PATH);
  let cache: FrontendHandshakeCache | undefined;
  const findings: FrontendHandshakeFinding[] = problems.map((problem) => ({
    kind: 'invalid-pointer',
    pluginName: problem.pluginName,
    message: problem.message,
    issues: problem.issues,
  }));
  if (await dependencies.fs.exists(cachePath)) {
    cache = parseFrontendHandshakeCache(await dependencies.fs.readFile(cachePath));
    if (!cache) findings.push({ kind: 'invalid-cache', path: FRONTEND_HANDSHAKE_CACHE_PATH });
  }
  const cached = cache?.plugins ?? {};
  for (const declared of pointers) {
    const probed = await dependencies.probe(projectRoot, declared.moduleSpecifier);
    if (probed.status === 'failed') {
      findings.push({
        kind: 'probe-failed',
        pluginName: declared.pluginName,
        message: `${declared.moduleSpecifier}: ${probed.message}`,
      });
      continue;
    }
    const entry = Object.hasOwn(cached, declared.pluginName)
      ? cached[declared.pluginName]
      : undefined;
    if (!entry) {
      findings.push({
        kind: 'not-generated',
        pluginName: declared.pluginName,
        module: probed.handshakes,
      });
      continue;
    }
    findings.push(
      entry.export === declared.pointer.export &&
        sameFrontendHandshakes(entry.handshakes, probed.handshakes)
        ? { kind: 'current', pluginName: declared.pluginName, handshakes: probed.handshakes }
        : {
          kind: 'drift',
          pluginName: declared.pluginName,
          moduleExport: declared.pointer.export,
          cachedExport: entry.export,
          module: probed.handshakes,
          cached: entry.handshakes,
        },
    );
  }
  const declaredNames = new Set([
    ...pointers.map((entry) => entry.pluginName),
    ...problems.map((entry) => entry.pluginName),
  ]);
  for (const name of Object.keys(cached).sort()) {
    if (!declaredNames.has(name)) {
      findings.push({ kind: 'orphaned', pluginName: name, cached: cached[name].handshakes });
    }
  }
  return findings;
}

function cacheEntry(
  declared: DeclaredFrontendPointer,
  handshakes: readonly FrontendHandshake[],
): FrontendHandshakeCacheEntry {
  return {
    export: declared.pointer.export,
    framework: declared.pointer.framework,
    handshakes,
  };
}
