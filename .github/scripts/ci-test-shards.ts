import { dirname, globToRegExp, join, normalize, relative } from '@std/path';
import { parse } from 'jsr:@std/jsonc@1';

/** Measured module duration and result count from a native Deno JUnit timing pass. */
export interface TestTiming {
  path: string;
  durationMs: number;
  tests: number;
}

/** Checked-in measured weights and suggested assignments; discovery owns the current test set. */
export interface ShardManifest {
  schemaVersion: 1;
  source: string;
  shardCount: number;
  files: Array<TestTiming & { shard: number }>;
}

/** Test lanes in the CI matrix; changing this also requires updating its matrix include list. */
export const CI_TEST_SHARD_COUNT = 6;

/** Dedicated shard that provisions Garnet/Redis in CI; all Garnet/Redis tests are pinned here. */
export const GARNET_SHARD_INDEX = 1;

/** Estimate until a native timing pass measures a new module. */
export const UNMEASURED_DURATION_MS = 1000;

export interface RuntimeAssignment {
  files: ShardManifest['files'];
  garnetFiles: string[];
  unmeasured: string[];
  removed: string[];
  rebalanced: boolean;
}

interface Selection {
  base: string;
  exclude: RegExp[];
  include?: RegExp[];
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'vendor', '.deno']);
const SKIP_PATHS = new Set(['.llm/runs']);
const TEST_NAME = /(?:^test|[._]test)\.[cm]?[jt]sx?$/;

/** Pattern identifying Garnet/Redis integration environment variables. */
export const GARNET_ENV_RE: RegExp = /\bNETSCRIPT_TEST_(?:GARNET|REDIS)_URL\b/;

const RELATIVE_IMPORT_RE =
  /(?:\b(?:import|export)\s+(?:type\s+)?(?:[^;'"\n]{0,200}\s+from\s+)?|\bfrom\s+|\bimport\(\s*|\bimport\.meta\.resolve\(\s*|\bnew\s+URL\(\s*)['"](\.[^'"\n]+)['"]/g;

function patterns(value: unknown): RegExp[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('Test selection must be an array of path patterns');
  }
  return value.map((item: string) => globToRegExp(item.replace(/\/$/, '') + '/**'))
    .concat(value.map((item: string) => globToRegExp(item.replace(/\/$/, ''))));
}

function selected(path: string, selections: Selection[], directory: boolean): boolean {
  return selections.every(({ base, exclude, include }) => {
    const local = path.slice(base.length).replace(/^\//, '');
    return !exclude.some((pattern) => pattern.test(local)) &&
      (directory || !include || include.some((pattern) => pattern.test(local)));
  });
}

/** Discover test modules using repository names and config selectors, including hidden tooling. */
export async function discoverTests(root: string = Deno.cwd()): Promise<string[]> {
  const files: string[] = [];
  async function visit(directory: string, inherited: Selection[]): Promise<void> {
    const entries: Deno.DirEntry[] = [];
    for await (const entry of Deno.readDir(directory)) entries.push(entry);
    const config = entries.find((entry) => entry.name === 'deno.json') ??
      entries.find((entry) => entry.name === 'deno.jsonc');
    const selections = [...inherited];
    if (config) {
      const value = parse(await Deno.readTextFile(join(directory, config.name)));
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Invalid config in ${directory}`);
      }
      const test = value.test;
      const selectors = test && typeof test === 'object' && !Array.isArray(test) ? test : {};
      selections.push({
        base: relative(root, directory).replaceAll('\\', '/'),
        exclude: [...patterns(value.exclude ?? []), ...patterns(selectors.exclude ?? [])],
        include: selectors.include === undefined ? undefined : patterns(selectors.include),
      });
    }
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const path = relative(root, absolute).replaceAll('\\', '/');
      if (SKIP_PATHS.has(path) || !selected(path, selections, entry.isDirectory)) continue;
      if (entry.isDirectory && !SKIP_DIRS.has(entry.name)) await visit(absolute, selections);
      else if (entry.isFile && TEST_NAME.test(entry.name)) files.push(path);
    }
  }
  await visit(root, []);
  return files.sort();
}

/** Result of scanning discovered tests and their local dependency graph for Garnet/Redis usage. */
export interface GarnetAnalysis {
  /** Discovered test modules that directly or transitively reference Garnet/Redis env vars. */
  garnetTests: Set<string>;
  /** All files reachable from discovered tests that directly reference Garnet/Redis env vars. */
  coveredDirectFiles: Set<string>;
}

/**
 * Analyze discovered test modules and their local relative import / `import()` /
 * `import.meta.resolve()` / `new URL('./...', import.meta.url)` graph for direct or transitive
 * references to `NETSCRIPT_TEST_GARNET_URL` or `NETSCRIPT_TEST_REDIS_URL`.
 */
export async function analyzeGarnetReferences(
  root: string,
  discovered: readonly string[],
): Promise<GarnetAnalysis> {
  const directGarnet = new Set<string>();
  const revDeps = new Map<string, string[]>();
  const explored = new Set<string>();
  const exploreQueue: string[] = [...discovered];

  // Phase 1: O(V + E) single-pass traversal of local relative imports from discovered tests.
  while (exploreQueue.length > 0) {
    const relPath = exploreQueue.pop()!;
    if (explored.has(relPath)) continue;
    explored.add(relPath);
    if (relPath.startsWith('..') || relPath.includes('/node_modules/')) continue;

    let text: string;
    try {
      text = await Deno.readTextFile(join(root, relPath));
    } catch {
      continue;
    }

    if (GARNET_ENV_RE.test(text)) {
      directGarnet.add(relPath);
    }

    const baseDir = dirname(relPath);
    for (const match of text.matchAll(RELATIVE_IMPORT_RE)) {
      const spec = match[1];
      if (!spec || !/\.[cm]?[jt]sx?$/.test(spec)) continue;
      const dep = normalize(join(baseDir, spec)).replaceAll('\\', '/');
      if (dep.startsWith('..') || dep.includes('/node_modules/')) continue;
      const parents = revDeps.get(dep) ?? [];
      parents.push(relPath);
      revDeps.set(dep, parents);
      if (!explored.has(dep)) exploreQueue.push(dep);
    }
  }

  // Phase 2: O(V + E) reverse-BFS from every direct Garnet/Redis reference to all transitive importers.
  const reachable = new Set<string>(directGarnet);
  const reverseQueue: string[] = [...directGarnet];
  while (reverseQueue.length > 0) {
    const node = reverseQueue.pop()!;
    for (const parent of revDeps.get(node) ?? []) {
      if (!reachable.has(parent)) {
        reachable.add(parent);
        reverseQueue.push(parent);
      }
    }
  }

  const garnetTests = new Set<string>();
  for (const file of discovered) {
    if (reachable.has(file)) garnetTests.add(file);
  }
  return { garnetTests, coveredDirectFiles: directGarnet };
}

/**
 * Detect every discovered test module that directly or transitively references
 * `NETSCRIPT_TEST_GARNET_URL` or `NETSCRIPT_TEST_REDIS_URL` through local relative imports,
 * dynamic `import('./...')`, `import.meta.resolve('./...')`, or `new URL('./...', import.meta.url)`.
 */
export async function detectGarnetTests(
  root: string,
  discovered: readonly string[],
): Promise<Set<string>> {
  return (await analyzeGarnetReferences(root, discovered)).garnetTests;
}

/**
 * Assign the slowest modules first to the least-loaded shard, with stable tie breaking.
 * When `garnetPaths` is supplied, every matching module is pinned to `GARNET_SHARD_INDEX` (shard 1)
 * first, and non-Garnet modules then balance across all shards to minimize max shard load.
 */
export function balanceTests(
  timings: TestTiming[],
  shardCount: number,
  garnetPaths?: ReadonlySet<string>,
): ShardManifest['files'] {
  if (!Number.isInteger(shardCount) || shardCount < 1 || shardCount > 256) {
    throw new Error('Invalid shard count');
  }
  const loads = Array<number>(shardCount).fill(0);
  const byDurationDesc = (a: TestTiming, b: TestTiming) =>
    b.durationMs - a.durationMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

  const pinned: TestTiming[] = [];
  const general: TestTiming[] = [];
  for (const file of timings) {
    if (garnetPaths?.has(file.path)) pinned.push(file);
    else general.push(file);
  }
  pinned.sort(byDurationDesc);
  general.sort(byDurationDesc);

  const garnetBucket = GARNET_SHARD_INDEX - 1;
  const assigned: ShardManifest['files'] = [];
  for (const file of pinned) {
    loads[garnetBucket] += Math.max(1, file.durationMs);
    assigned.push({ ...file, shard: GARNET_SHARD_INDEX });
  }
  for (const file of general) {
    const shard = loads.indexOf(Math.min(...loads));
    loads[shard] += Math.max(1, file.durationMs);
    assigned.push({ ...file, shard: shard + 1 });
  }
  return assigned.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Build exactly-once coverage from discovery, retaining known weights despite manifest drift. */
export function validateManifest(
  manifest: ShardManifest,
  discovered: string[],
  garnetPaths?: ReadonlySet<string>,
): RuntimeAssignment {
  const hint = 'Repair the timing data with update-ci-test-shards.ts <description> <junit.xml>.';
  if (manifest.schemaVersion !== 1 || !manifest.source || manifest.files.length === 0) {
    throw new Error(`Invalid manifest. ${hint}`);
  }
  const paths = manifest.files.map((file) => file.path).sort();
  const pathSet = new Set(paths);
  const discoveredSet = new Set(discovered);
  if (pathSet.size !== paths.length) throw new Error(`Duplicate test module. ${hint}`);
  if (discoveredSet.size !== discovered.length) {
    throw new Error('Duplicate discovery path; inspect discoverTests selectors.');
  }
  for (const file of manifest.files) {
    if (
      !Number.isFinite(file.durationMs) || file.durationMs < 0 ||
      !Number.isInteger(file.tests) || file.tests < 0
    ) {
      throw new Error(`Invalid measurement: ${file.path}. ${hint}`);
    }
  }
  const known = new Map(manifest.files.map((file) => [file.path, file]));
  const unmeasured = discovered.filter((path) => !pathSet.has(path)).sort();
  const removed = paths.filter((path) => !discoveredSet.has(path));
  const files = balanceTests(
    discovered.map((path) =>
      known.get(path) ?? { path, durationMs: UNMEASURED_DURATION_MS, tests: 0 }
    ),
    manifest.shardCount,
    garnetPaths,
  );
  const runtimePaths = files.map((file) => file.path);
  if (
    new Set(runtimePaths).size !== discovered.length ||
    runtimePaths.some((path) => !discoveredSet.has(path))
  ) throw new Error('Invalid runtime coverage; inspect balanceTests.');
  const garnetFiles = garnetPaths ? discovered.filter((path) => garnetPaths.has(path)).sort() : [];
  return {
    files,
    garnetFiles,
    unmeasured,
    removed,
    rebalanced: files.some((file) =>
      known.has(file.path) && known.get(file.path)!.shard !== file.shard
    ),
  };
}

/** Stale weights affect estimated balance, never whether a discovered test runs. */
export function reportTimingDrift(assignment: RuntimeAssignment): void {
  if (assignment.unmeasured.length || assignment.removed.length || assignment.rebalanced) {
    console.warn(JSON.stringify({
      warning:
        'Timing data drift; all discovered modules will run. Refresh with update-ci-test-shards.ts <description> <junit.xml>.',
      unmeasured: assignment.unmeasured,
      removed: assignment.removed,
      rebalanced: assignment.rebalanced,
    }));
  }
}

if (import.meta.main) {
  const manifest: ShardManifest = JSON.parse(
    await Deno.readTextFile('.github/scripts/ci-test-shards.json'),
  );
  const discovered = await discoverTests();
  const garnetPaths = await detectGarnetTests(Deno.cwd(), discovered);
  const assignment = validateManifest(manifest, discovered, garnetPaths);
  reportTimingDrift(assignment);
  console.log(JSON.stringify({
    modules: discovered.length,
    garnetModules: assignment.garnetFiles.length,
    shards: manifest.shardCount,
  }));
}
