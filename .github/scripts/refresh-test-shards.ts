import { dirname, join, resolve } from '@std/path';
import {
  balanceTests,
  CI_TEST_SHARD_COUNT,
  detectGarnetTests,
  discoverTests,
  GARNET_SHARD_INDEX,
  type ShardManifest,
  type TestTiming,
  UNMEASURED_DURATION_MS,
  validateManifest,
} from './ci-test-shards.ts';
import { parseTimings, readCases, registrationKey } from './update-ci-test-shards.ts';

/** Number of balanced measurement buckets used by the weekly timing refresh workflow. */
export const REFRESH_BUCKET_COUNT: number = CI_TEST_SHARD_COUNT;

/**
 * Discovered test entry modules whose tests are registered inside non-`_test.ts` helper files,
 * so Deno's JUnit XML names the helper module rather than the entry file unless measured singly.
 */
export const HELPER_REGISTERED_MODULES: readonly string[] = [
  'packages/plugin-directory-core/src/testing/testing_test.ts',
  'packages/directory-ldap/tests/conformance_test.ts',
  'packages/kv/tests/watch-reorder_test.ts',
  'packages/kv/tests/watch-review_test.ts',
  'packages/kv/tests/watch-confirm_test.ts',
];

const HELPER_REGISTERED_SET = new Set<string>(HELPER_REGISTERED_MODULES);

export interface RefreshPlan {
  buckets: Map<number, string[]>;
  helperModules: string[];
}

export interface HelperManifestEntry {
  module: string;
  file: string;
}

export interface RefreshSummary {
  modules: number;
  garnetModules: number;
  garnetShard: number;
  tests: number;
  loadsMs: number[];
}

/**
 * Partition all discovered test modules into duration-balanced measurement buckets (using
 * `balanceTests` with prior manifest timings when available) and separate helper-registered
 * modules that must be measured individually. All Garnet/Redis modules are pinned to bucket 1.
 */
export function planRefreshBuckets(
  discovered: readonly string[],
  garnetPaths: ReadonlySet<string>,
  previousManifest?: ShardManifest,
  bucketCount: number = REFRESH_BUCKET_COUNT,
): RefreshPlan {
  const discoveredSet = new Set(discovered);
  const missingHelpers = HELPER_REGISTERED_MODULES.filter((mod) => !discoveredSet.has(mod));
  if (missingHelpers.length > 0) {
    throw new Error(
      `HELPER_REGISTERED_MODULES contains unknown discovered paths: ${missingHelpers.join(', ')}`,
    );
  }

  const helperModules = discovered.filter((path) => HELPER_REGISTERED_SET.has(path)).sort();
  const regular = discovered.filter((path) => !HELPER_REGISTERED_SET.has(path));

  const knownWeights = new Map<string, TestTiming>();
  if (previousManifest) {
    for (const file of previousManifest.files) {
      knownWeights.set(file.path, {
        path: file.path,
        durationMs: file.durationMs,
        tests: file.tests,
      });
    }
  }

  const weighted: TestTiming[] = regular.map((path) =>
    knownWeights.get(path) ?? { path, durationMs: UNMEASURED_DURATION_MS, tests: 0 }
  );
  const assigned = balanceTests(weighted, bucketCount, garnetPaths);
  const buckets = new Map<number, string[]>();
  for (let i = 1; i <= bucketCount; i++) buckets.set(i, []);
  for (const file of assigned) {
    buckets.get(file.shard)!.push(file.path);
  }
  for (const files of buckets.values()) files.sort();

  return { buckets, helperModules };
}

async function readNonEmptyXml(xmlPath: string, label: string): Promise<string> {
  let stat: Deno.FileInfo;
  try {
    stat = await Deno.stat(xmlPath);
  } catch (error) {
    throw new Error(`Missing JUnit XML for ${label}: ${xmlPath}`, { cause: error });
  }
  if (!stat.isFile || stat.size === 0) {
    throw new Error(`Empty JUnit XML for ${label}: ${xmlPath}`);
  }
  const xml = await Deno.readTextFile(xmlPath);
  if (xml.trim().length === 0) {
    throw new Error(`Blank JUnit XML for ${label}: ${xmlPath}`);
  }
  return xml;
}

/**
 * Validate a single regular bucket XML: must exist, be non-empty, parse cleanly, and contain a
 * fresh timing entry for every expected module in the bucket.
 */
export async function verifyRegularBucketXml(
  xmlPath: string,
  expectedModules: readonly string[],
  label: string,
): Promise<TestTiming[]> {
  const xml = await readNonEmptyXml(xmlPath, label);
  const parsed = parseTimings(xml);
  const measured = new Set(parsed.map((item) => item.path));
  const expectedSet = new Set(expectedModules);
  const missing = expectedModules.filter((mod) => !measured.has(mod));
  const extra = [...measured].filter((mod) => !expectedSet.has(mod));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Incomplete JUnit timing coverage for ${label}: missing=[${missing.join(', ')}] extra=[${
        extra.join(', ')
      }]`,
    );
  }
  return parsed;
}

/**
 * Validate a single helper-registered module XML: must exist, be non-empty, and contain at least
 * one JUnit test case attributed to `modulePath`.
 */
export async function verifyHelperModuleXml(
  xmlPath: string,
  modulePath: string,
): Promise<{ timing: TestTiming; xml: string }> {
  const xml = await readNonEmptyXml(xmlPath, `helper ${modulePath}`);
  const { cases } = readCases(xml);
  if (cases.length === 0) {
    throw new Error(`Helper JUnit XML recorded 0 test cases for ${modulePath}: ${xmlPath}`);
  }
  const registrations = new Map<string, string>();
  for (const item of cases) {
    registrations.set(registrationKey(item), modulePath);
  }
  const parsed = parseTimings(xml, registrations);
  return {
    xml,
    timing: {
      path: modulePath,
      durationMs: parsed.reduce((sum, entry) => sum + entry.durationMs, 0),
      tests: parsed.reduce((sum, entry) => sum + entry.tests, 0),
    },
  };
}

async function loadOptionalManifest(root: string): Promise<ShardManifest | undefined> {
  try {
    const manifest: ShardManifest = JSON.parse(
      await Deno.readTextFile(join(root, '.github/scripts/ci-test-shards.json')),
    );
    validateManifest(manifest, manifest.files.map((file) => file.path));
    return manifest;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/** Execute one balanced measurement bucket (plus helper modules on bucket 1) fail-closed. */
export async function measureBucket(
  bucketIndex: number,
  outDir: string,
  root: string = Deno.cwd(),
  bucketCount: number = REFRESH_BUCKET_COUNT,
): Promise<void> {
  if (!Number.isInteger(bucketIndex) || bucketIndex < 1 || bucketIndex > bucketCount) {
    throw new Error(`Invalid bucket index ${bucketIndex} (expected 1..${bucketCount})`);
  }
  const discovered = await discoverTests(root);
  const garnetPaths = await detectGarnetTests(root, discovered);
  const previous = await loadOptionalManifest(root);
  const plan = planRefreshBuckets(discovered, garnetPaths, previous, bucketCount);

  const outAbsolute = resolve(root, outDir);
  await Deno.mkdir(outAbsolute, { recursive: true });

  const files = plan.buckets.get(bucketIndex) ?? [];
  if (files.length > 0) {
    const xmlPath = join(outAbsolute, `bucket-${bucketIndex}.xml`);
    const res = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'test',
        '--no-check',
        '--allow-all',
        '--unstable-kv',
        `--junit-path=${xmlPath}`,
        ...files,
      ],
      stdout: 'null',
      stderr: 'inherit',
    }).output();
    if (res.code !== 0) {
      let coverageDetail = '';
      try {
        await verifyRegularBucketXml(xmlPath, files, `bucket-${bucketIndex}`);
      } catch (coverageErr) {
        coverageDetail = ` (${
          coverageErr instanceof Error ? coverageErr.message : String(coverageErr)
        })`;
      }
      throw new Error(
        `Refresh measurement bucket ${bucketIndex} exited with code ${res.code}${coverageDetail}`,
      );
    }
    const timings = await verifyRegularBucketXml(xmlPath, files, `bucket-${bucketIndex}`);
    console.log(JSON.stringify({
      bucket: bucketIndex,
      files: files.length,
      measured: timings.length,
      tests: timings.reduce((sum, t) => sum + t.tests, 0),
    }));
  }

  if (bucketIndex === GARNET_SHARD_INDEX) {
    const helperEntries: HelperManifestEntry[] = [];
    for (const [idx, mod] of plan.helperModules.entries()) {
      const file = `helper-${idx}.xml`;
      const xmlPath = join(outAbsolute, file);
      const res = await new Deno.Command(Deno.execPath(), {
        cwd: root,
        args: [
          'test',
          '--no-check',
          '--allow-all',
          '--unstable-kv',
          `--junit-path=${xmlPath}`,
          mod,
        ],
        stdout: 'null',
        stderr: 'inherit',
      }).output();
      if (res.code !== 0) {
        throw new Error(`Refresh measurement helper ${mod} exited with code ${res.code}`);
      }
      const { timing } = await verifyHelperModuleXml(xmlPath, mod);
      console.log(
        JSON.stringify({ helper: mod, tests: timing.tests, durationMs: timing.durationMs }),
      );
      helperEntries.push({ module: mod, file });
    }
    await Deno.writeTextFile(
      join(outAbsolute, 'helper-manifest.json'),
      JSON.stringify(helperEntries, null, 2) + '\n',
    );
  }
}

/**
 * Rebuild `.github/scripts/ci-test-shards.json` strictly from freshly measured bucket and helper
 * JUnit XMLs (never preserving stale measurements). Fails closed if any expected XML is missing,
 * empty, or omits any discovered test module.
 */
export async function mergeRefreshTimings(
  inDir: string,
  description: string,
  root: string = Deno.cwd(),
  bucketCount: number = REFRESH_BUCKET_COUNT,
): Promise<RefreshSummary> {
  if (!description.trim()) {
    throw new Error('Refresh description must be non-empty');
  }
  const inAbsolute = resolve(root, inDir);
  const discovered = await discoverTests(root);
  const discoveredSet = new Set(discovered);
  const garnetPaths = await detectGarnetTests(root, discovered);
  const previous = await loadOptionalManifest(root);
  const plan = planRefreshBuckets(discovered, garnetPaths, previous, bucketCount);

  const freshTimings = new Map<string, TestTiming>();

  for (let i = 1; i <= bucketCount; i++) {
    const expectedFiles = plan.buckets.get(i) ?? [];
    if (expectedFiles.length === 0) continue;
    const xmlPath = join(inAbsolute, `bucket-${i}.xml`);
    const parsed = await verifyRegularBucketXml(xmlPath, expectedFiles, `bucket-${i}`);
    for (const timing of parsed) {
      if (freshTimings.has(timing.path)) {
        throw new Error(`Duplicate module measurement across buckets: ${timing.path}`);
      }
      freshTimings.set(timing.path, timing);
    }
  }

  const helperManifestPath = join(inAbsolute, 'helper-manifest.json');
  let helperEntries: HelperManifestEntry[];
  try {
    helperEntries = JSON.parse(await Deno.readTextFile(helperManifestPath));
  } catch (error) {
    throw new Error(`Missing or invalid helper-manifest.json at ${helperManifestPath}`, {
      cause: error,
    });
  }
  if (!Array.isArray(helperEntries)) {
    throw new Error(`Invalid helper-manifest.json: expected array`);
  }
  const helperEntryByModule = new Map<string, HelperManifestEntry>();
  for (const entry of helperEntries) {
    helperEntryByModule.set(entry.module, entry);
  }
  for (const mod of plan.helperModules) {
    const entry = helperEntryByModule.get(mod);
    if (!entry) {
      throw new Error(`Missing helper-manifest.json entry for ${mod}`);
    }
    const { timing } = await verifyHelperModuleXml(join(inAbsolute, entry.file), mod);
    freshTimings.set(mod, timing);
  }

  const missing = discovered.filter((path) => !freshTimings.has(path));
  const extra = [...freshTimings.keys()].filter((path) => !discoveredSet.has(path));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Fresh timing pass differs from discovery; missing=[${missing.join(', ')}] extra=[${
        extra.join(', ')
      }]`,
    );
  }

  const manifest: ShardManifest = {
    schemaVersion: 1,
    source: description,
    shardCount: CI_TEST_SHARD_COUNT,
    files: balanceTests([...freshTimings.values()], CI_TEST_SHARD_COUNT, garnetPaths),
  };
  const manifestPath = join(root, '.github/scripts/ci-test-shards.json');
  await Deno.mkdir(dirname(manifestPath), { recursive: true });
  await Deno.writeTextFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  return {
    modules: manifest.files.length,
    garnetModules: garnetPaths.size,
    garnetShard: GARNET_SHARD_INDEX,
    tests: manifest.files.reduce((sum, file) => sum + file.tests, 0),
    loadsMs: Array.from(
      { length: manifest.shardCount },
      (_, idx) =>
        manifest.files
          .filter((file) => file.shard === idx + 1)
          .reduce((sum, file) => sum + file.durationMs, 0),
    ),
  };
}

if (import.meta.main) {
  const [subcommand, ...rest] = Deno.args;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith('--') && i + 1 < rest.length) {
      flags.set(token.slice(2), rest[++i]);
    } else {
      throw new Error(`Unexpected argument: ${token}`);
    }
  }
  const buckets = flags.has('buckets') ? Number(flags.get('buckets')) : REFRESH_BUCKET_COUNT;
  if (subcommand === 'measure') {
    const bucket = Number(flags.get('bucket'));
    const outDir = flags.get('out-dir');
    if (!outDir || !Number.isInteger(bucket)) {
      throw new Error(
        'Usage: refresh-test-shards.ts measure --bucket <n> --out-dir <dir> [--buckets <n>]',
      );
    }
    await measureBucket(bucket, outDir, Deno.cwd(), buckets);
  } else if (subcommand === 'merge') {
    const inDir = flags.get('in-dir');
    const description = flags.get('description');
    if (!inDir || !description) {
      throw new Error(
        'Usage: refresh-test-shards.ts merge --in-dir <dir> --description <text> [--buckets <n>]',
      );
    }
    const summary = await mergeRefreshTimings(inDir, description, Deno.cwd(), buckets);
    console.log(JSON.stringify(summary));
  } else {
    throw new Error('Usage: refresh-test-shards.ts <measure|merge> ...');
  }
}
