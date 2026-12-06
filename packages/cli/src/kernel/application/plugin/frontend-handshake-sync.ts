import {
  collectFrontendPointers,
  type DeclaredFrontendPointer,
  describeRejectedEnvelope,
  FRONTEND_HANDSHAKE_CACHE_PATH,
  FRONTEND_HANDSHAKE_CACHE_VERSION,
  type FrontendHandshake,
  type FrontendHandshakeCache,
  type FrontendHandshakeCacheEntry,
  type FrontendHandshakeCacheStore,
  FrontendHandshakeCacheUnsafeError,
  type InstalledInstallerManifest,
  parseFrontendHandshakeCache,
  partitionRejectedEnvelopes,
  type RejectedFrontendEnvelope,
  renderFrontendHandshakeCache,
  sameFrontendHandshakes,
} from './frontend-handshake.ts';

/** Module the probe imports, and the configuration that resolves that module's imports. */
export interface FrontendModuleTarget {
  /** Module specifier the probe entry imports statically. */
  readonly specifier: string;
  /** Configuration file for resolving the module graph; omitted means no configuration. */
  readonly configPath?: string;
  /**
   * Directory the module may read at evaluation time, such as a local package root; omitted
   * means the module may read nothing.
   */
  readonly readRoot?: string;
}

/** Outcome of reading one frontend module's handshakes out of process. */
export type FrontendHandshakeProbeResult =
  | {
    readonly status: 'derived';
    readonly handshakes: readonly FrontendHandshake[];
    readonly rejected: readonly RejectedFrontendEnvelope[];
    /** Sanitized contribution envelopes when collected by the shared combined probe. */
    readonly envelopes?: readonly unknown[];
  }
  | { readonly status: 'failed'; readonly message: string };

/** One frontend module probed during handshake preparation, reusable by registry emitters. */
export interface ProbedFrontendModule {
  /** Validated pointer and host installation record resolved for this module. */
  readonly declared: DeclaredFrontendPointer;
  /** Resolved module specifier and configuration target. */
  readonly target: FrontendModuleTarget;
  /** Sanitized contribution envelopes exported by the module. */
  readonly envelopes: readonly unknown[];
}

/** `fetch` resolves the module graph first (generation); `cached-only` never fetches (doctor). */
export type FrontendProbeResolution = 'fetch' | 'cached-only';

/** Read a frontend module's handshakes without executing it in the host process. */
export type ProbeFrontendHandshakes = (
  projectRoot: string,
  target: FrontendModuleTarget,
  resolution: FrontendProbeResolution,
) => Promise<FrontendHandshakeProbeResult>;

/**
 * Resolve the module a declared pointer names through its installation record, or explain why it
 * cannot be resolved.
 */
export type ResolveFrontendModule = (
  projectRoot: string,
  declared: DeclaredFrontendPointer,
) => Promise<FrontendModuleTarget | { readonly error: string }>;

/** Read every installed `scaffold.plugin.json` copy in a project. */
export type ReadInstalledInstallerManifests = (
  projectRoot: string,
) => Promise<readonly InstalledInstallerManifest[]>;

/** Ports used to prepare, commit, and inspect the frontend handshake cache. */
export interface FrontendHandshakeDependencies {
  /** Contained cache storage. */
  readonly cache: FrontendHandshakeCacheStore;
  /** Installed manifest reader. */
  readonly readInstalledManifests: ReadInstalledInstallerManifests;
  /** Pointer-to-module resolver. */
  readonly resolveModule: ResolveFrontendModule;
  /** Out-of-process handshake reader. */
  readonly probe: ProbeFrontendHandshakes;
}

/** Generation failure listing every installation whose frontend pointer could not be used. */
export class FrontendHandshakeGenerationError extends Error {
  /** Create the error from per-installation failure lines. */
  constructor(readonly failures: readonly string[]) {
    super(
      `Frontend pointer validation failed for ${failures.length} installation(s):\n${
        failures.map((failure) => `  - ${failure}`).join('\n')
      }`,
    );
    this.name = 'FrontendHandshakeGenerationError';
  }
}

/** An advisory-family envelope that was excluded instead of failing generation. */
export interface FrontendEnvelopeExclusion {
  /** Installation whose module exported the envelope. */
  readonly installationId: string;
  /** Published package name of the installation. */
  readonly packageName: string;
  /** Description naming the family and envelope index. */
  readonly message: string;
}

/** Result of committing the frontend handshake cache. */
export interface FrontendHandshakeGenerationResult {
  /** Project-relative cache path. */
  readonly path: string;
  /** Installations whose handshakes were recorded, sorted by installation id. */
  readonly plugins: readonly string[];
  /** What happened to the cache file. */
  readonly outcome: 'written' | 'unchanged' | 'removed' | 'absent' | 'dry-run';
}

/** Validated, probed handshakes waiting to be published once the rest of generation succeeds. */
export interface PreparedFrontendHandshakes {
  /** Installations whose handshakes will be recorded, sorted by installation id. */
  readonly plugins: readonly string[];
  /** Advisory-family envelopes that were excluded. */
  readonly excluded: readonly FrontendEnvelopeExclusion[];
  /** Pre-probed frontend modules keyed by installation id, when collected during preparation. */
  readonly probedModules?: ReadonlyMap<string, ProbedFrontendModule>;
  /** Publish (or, with `dryRun`, only compare) the cache. */
  commit(dryRun: boolean): Promise<FrontendHandshakeGenerationResult>;
}

/**
 * Validate every installed frontend pointer and read the handshakes its module declares, without
 * writing anything.
 *
 * Throws {@linkcode FrontendHandshakeGenerationError} naming each installation whose manifest,
 * installation record, pointer, module, or blocking-family envelope is invalid. The returned `commit` publishes the cache; call it
 * only after the rest of generation succeeds, so a failed generation never leaves a current cache.
 */
export async function prepareFrontendHandshakes(
  projectRoot: string,
  dependencies: FrontendHandshakeDependencies,
): Promise<PreparedFrontendHandshakes> {
  const { pointers, problems } = collectFrontendPointers(
    await dependencies.readInstalledManifests(projectRoot),
  );
  const failures = problems.map((problem) => `${problem.message} ${problem.issues.join('; ')}`);
  const plugins: Record<string, FrontendHandshakeCacheEntry> = {};
  const excluded: FrontendEnvelopeExclusion[] = [];
  const probedModules = new Map<string, ProbedFrontendModule>();
  for (const declared of pointers) {
    const resolved = await probeDeclaredWithTarget(projectRoot, declared, dependencies, 'fetch');
    const subject = `Installation "${declared.installationId}" (${declared.packageName}) ` +
      `frontend export ${declared.pointer.export}`;
    if (resolved.probed.status === 'failed') {
      failures.push(`${subject}: ${resolved.probed.message}`);
      continue;
    }
    const { blocking, advisory } = partitionRejectedEnvelopes(resolved.probed.rejected);
    if (blocking.length > 0) {
      failures.push(`${subject}: ${blocking.map(describeRejectedEnvelope).join('; ')}`);
      continue;
    }
    for (const entry of advisory) {
      excluded.push({
        installationId: declared.installationId,
        packageName: declared.packageName,
        message: describeRejectedEnvelope(entry),
      });
    }
    plugins[declared.installationId] = {
      packageName: declared.packageName,
      export: declared.pointer.export,
      framework: declared.pointer.framework,
      handshakes: resolved.probed.handshakes,
    };
    if (resolved.target && resolved.probed.envelopes !== undefined) {
      probedModules.set(declared.installationId, {
        declared,
        target: resolved.target,
        envelopes: resolved.probed.envelopes,
      });
    }
  }
  if (failures.length > 0) throw new FrontendHandshakeGenerationError(failures);

  const names = Object.keys(plugins).sort();
  const content = names.length === 0 ? undefined : renderFrontendHandshakeCache({
    schemaVersion: FRONTEND_HANDSHAKE_CACHE_VERSION,
    plugins,
  });
  return {
    plugins: names,
    excluded,
    ...(probedModules.size > 0 ? { probedModules } : {}),
    commit: (dryRun) =>
      commitFrontendHandshakes(projectRoot, content, names, dryRun, dependencies.cache),
  };
}

async function commitFrontendHandshakes(
  projectRoot: string,
  content: string | undefined,
  plugins: readonly string[],
  dryRun: boolean,
  cache: FrontendHandshakeCacheStore,
): Promise<FrontendHandshakeGenerationResult> {
  const base = { path: FRONTEND_HANDSHAKE_CACHE_PATH, plugins } as const;
  const current = await cache.read(projectRoot);
  if (current.status === 'unsafe') {
    throw new FrontendHandshakeCacheUnsafeError(FRONTEND_HANDSHAKE_CACHE_PATH, current.reason);
  }
  if (content === undefined) {
    if (current.status === 'absent') return { ...base, outcome: 'absent' };
    if (dryRun) return { ...base, outcome: 'dry-run' };
    await cache.remove(projectRoot);
    return { ...base, outcome: 'removed' };
  }
  if (current.status === 'present' && current.text === content) {
    return { ...base, outcome: 'unchanged' };
  }
  if (dryRun) return { ...base, outcome: 'dry-run' };
  await cache.write(projectRoot, content);
  return { ...base, outcome: 'written' };
}

/** Who a finding is about: the host installation id, with the package name as provenance. */
interface FindingSubject {
  /** Host-assigned installation id (or the installation directory without a record). */
  readonly installationId: string;
  /** Published package name, when known. */
  readonly packageName?: string;
}

/** One installation's frontend handshake state, compared against the generated cache. */
export type FrontendHandshakeFinding =
  | FindingSubject & {
    readonly kind: 'current';
    readonly handshakes: readonly FrontendHandshake[];
  }
  | FindingSubject & {
    readonly kind: 'drift';
    readonly moduleExport: string;
    readonly cachedExport: string;
    readonly module: readonly FrontendHandshake[];
    readonly cached: readonly FrontendHandshake[];
  }
  | FindingSubject & {
    readonly kind: 'not-generated';
    readonly module: readonly FrontendHandshake[];
  }
  | FindingSubject & {
    readonly kind: 'orphaned';
    readonly cached: readonly FrontendHandshake[];
  }
  | FindingSubject & {
    readonly kind: 'invalid-manifest' | 'invalid-pointer' | 'invalid-installation';
    readonly message: string;
    readonly issues: readonly string[];
  }
  | FindingSubject & {
    readonly kind: 'probe-failed' | 'invalid-envelope' | 'excluded';
    readonly message: string;
  }
  | { readonly kind: 'invalid-cache'; readonly path: string }
  | { readonly kind: 'unsafe-cache'; readonly path: string; readonly reason: string };

/**
 * Compare each installed frontend module's handshakes with the generated cache, read-only.
 *
 * Modules are probed with `cached-only` resolution, so diagnosis never fetches. Returns no findings
 * when no manifest problem, frontend pointer, or cache exists.
 */
export async function inspectFrontendHandshakes(
  projectRoot: string,
  dependencies: FrontendHandshakeDependencies,
): Promise<readonly FrontendHandshakeFinding[]> {
  const { pointers, problems } = collectFrontendPointers(
    await dependencies.readInstalledManifests(projectRoot),
  );
  const findings: FrontendHandshakeFinding[] = problems.map((problem) => ({
    kind: problem.kind,
    installationId: problem.installationId,
    message: problem.message,
    issues: problem.issues,
  }));
  const cached = await readCache(projectRoot, dependencies.cache, findings);
  for (const declared of pointers) {
    const probed = await probeDeclared(projectRoot, declared, dependencies, 'cached-only');
    const subject = { installationId: declared.installationId, packageName: declared.packageName };
    if (probed.status === 'failed') {
      findings.push({
        ...subject,
        kind: 'probe-failed',
        message: `export ${declared.pointer.export}: ${probed.message}`,
      });
      continue;
    }
    const { blocking, advisory } = partitionRejectedEnvelopes(probed.rejected);
    for (const entry of advisory) {
      findings.push({ ...subject, kind: 'excluded', message: describeRejectedEnvelope(entry) });
    }
    if (blocking.length > 0) {
      findings.push({
        ...subject,
        kind: 'invalid-envelope',
        message: blocking.map(describeRejectedEnvelope).join('; '),
      });
      continue;
    }
    const entry = Object.hasOwn(cached, declared.installationId)
      ? cached[declared.installationId]
      : undefined;
    if (!entry) {
      findings.push({ ...subject, kind: 'not-generated', module: probed.handshakes });
      continue;
    }
    findings.push(
      entry.export === declared.pointer.export && entry.packageName === declared.packageName &&
        sameFrontendHandshakes(entry.handshakes, probed.handshakes)
        ? { ...subject, kind: 'current', handshakes: probed.handshakes }
        : {
          ...subject,
          kind: 'drift',
          moduleExport: declared.pointer.export,
          cachedExport: entry.export,
          module: probed.handshakes,
          cached: entry.handshakes,
        },
    );
  }
  const declaredIds = new Set([
    ...pointers.map((entry) => entry.installationId),
    ...problems.map((entry) => entry.installationId),
  ]);
  for (const id of Object.keys(cached).sort()) {
    if (!declaredIds.has(id)) {
      findings.push({
        kind: 'orphaned',
        installationId: id,
        packageName: cached[id].packageName,
        cached: cached[id].handshakes,
      });
    }
  }
  return findings;
}

async function readCache(
  projectRoot: string,
  store: FrontendHandshakeCacheStore,
  findings: FrontendHandshakeFinding[],
): Promise<FrontendHandshakeCache['plugins']> {
  const current = await store.read(projectRoot);
  if (current.status === 'unsafe') {
    findings.push({
      kind: 'unsafe-cache',
      path: FRONTEND_HANDSHAKE_CACHE_PATH,
      reason: current.reason,
    });
    return {};
  }
  if (current.status === 'absent') return {};
  const cache = parseFrontendHandshakeCache(current.text);
  if (!cache) findings.push({ kind: 'invalid-cache', path: FRONTEND_HANDSHAKE_CACHE_PATH });
  return cache?.plugins ?? {};
}

async function probeDeclaredWithTarget(
  projectRoot: string,
  declared: DeclaredFrontendPointer,
  dependencies: FrontendHandshakeDependencies,
  resolution: FrontendProbeResolution,
): Promise<{
  readonly target?: FrontendModuleTarget;
  readonly probed: FrontendHandshakeProbeResult;
}> {
  const target = await dependencies.resolveModule(projectRoot, declared);
  if ('error' in target) return { probed: { status: 'failed', message: target.error } };
  return { target, probed: await dependencies.probe(projectRoot, target, resolution) };
}

async function probeDeclared(
  projectRoot: string,
  declared: DeclaredFrontendPointer,
  dependencies: FrontendHandshakeDependencies,
  resolution: FrontendProbeResolution,
): Promise<FrontendHandshakeProbeResult> {
  return (await probeDeclaredWithTarget(projectRoot, declared, dependencies, resolution)).probed;
}
