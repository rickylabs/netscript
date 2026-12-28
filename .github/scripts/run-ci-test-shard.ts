import {
  detectGarnetTests,
  discoverTests,
  GARNET_SHARD_INDEX,
  reportTimingDrift,
  type ShardManifest,
  validateManifest,
} from './ci-test-shards.ts';
import type { TestReport } from '../../.llm/tools/run-deno-test.ts';
import { dirname, join, resolve } from '@std/path';

/** Default isolated OS worker processes per shard (`Deno.env`/`Deno.chdir` safe). */
export const DEFAULT_SHARD_WORKERS = 2;

export interface RunShardOptions {
  /** Number of parallel isolated child `deno test` OS processes. Default `CI_SHARD_WORKERS` or 2. */
  workers?: number;
}

/**
 * Partition one shard's modules into `workerCount` isolated OS-process buckets.
 * Any Garnet/Redis modules in this shard are pinned exclusively into Bucket 0 so no two OS
 * processes ever race against the shared `127.0.0.1:6379` Garnet container.
 */
export function partitionWorkerBuckets(
  shardFiles: readonly ShardManifest['files'][number][],
  workerCount: number,
  garnetPaths: ReadonlySet<string>,
): string[][] {
  if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 16) {
    throw new Error(`Invalid shard worker count: ${workerCount}`);
  }
  const effectiveWorkers = Math.min(workerCount, shardFiles.length);
  if (effectiveWorkers <= 1) {
    return [shardFiles.map((file) => file.path).sort()];
  }

  const byDurationDesc = (
    a: ShardManifest['files'][number],
    b: ShardManifest['files'][number],
  ) => b.durationMs - a.durationMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

  const garnet = shardFiles.filter((file) => garnetPaths.has(file.path)).sort(byDurationDesc);
  const general = shardFiles.filter((file) => !garnetPaths.has(file.path)).sort(byDurationDesc);

  const buckets: string[][] = Array.from({ length: effectiveWorkers }, () => []);
  const loads = Array<number>(effectiveWorkers).fill(0);

  for (const file of garnet) {
    buckets[0].push(file.path);
    loads[0] += Math.max(1, file.durationMs);
  }
  for (const file of general) {
    const idx = loads.indexOf(Math.min(...loads));
    buckets[idx].push(file.path);
    loads[idx] += Math.max(1, file.durationMs);
  }

  return buckets
    .filter((bucket) => bucket.length > 0)
    .map((bucket) => bucket.sort());
}

const MAX_COMBINED_TAIL_CHARS = 8192;

type ProcessFailure = NonNullable<TestReport['processFailure']>;
type ProcessStream = ProcessFailure['stdout'];

function combineStreams(streams: readonly ProcessStream[]): ProcessStream {
  const bytes = streams.reduce((total, stream) => total + stream.bytes, 0);
  const nonEmptyTails = streams.map((stream) => stream.tail).filter((tail) => tail.length > 0);
  const nonEmptyShas = streams.map((stream) => stream.sha256).filter((sha) => sha.length > 0);
  let tail = nonEmptyTails.join('\n---\n');
  let truncated = streams.some((stream) => stream.truncated);
  if (tail.length > MAX_COMBINED_TAIL_CHARS) {
    tail = tail.slice(tail.length - MAX_COMBINED_TAIL_CHARS);
    truncated = true;
  }
  return {
    bytes,
    sha256: nonEmptyShas.length === 1 ? nonEmptyShas[0] : '',
    tail,
    truncated,
  };
}

/** Combine every worker process failure without dropping secondary crashes or missing reports. */
export function combineProcessFailures(
  failures: readonly ProcessFailure[],
): ProcessFailure | undefined {
  if (failures.length === 0) return undefined;
  if (failures.length === 1) return failures[0];
  return {
    reason: failures.map((failure) => failure.reason).join(' | '),
    stdout: combineStreams(failures.map((failure) => failure.stdout)),
    stderr: combineStreams(failures.map((failure) => failure.stderr)),
  };
}

/** Merge per-worker `TestReport` outputs into one schema-v1 report preserving failure deduplication. */
export function mergeTestReports(
  reports: readonly TestReport[],
  options: {
    command: string[];
    cwd: string;
    durationMs: number;
    exitCode: number;
    extraProcessFailures?: readonly ProcessFailure[];
  },
): TestReport {
  let passed = 0;
  let failed = 0;
  let ignored = 0;
  const grouped = new Map<
    string,
    { message: string; count: number; tests: TestReport['failures'][number]['tests'] }
  >();
  const processFailures: ProcessFailure[] = [];

  for (const report of reports) {
    passed += report.summary.passed;
    failed += report.summary.failed;
    ignored += report.summary.ignored;
    for (const group of report.failures) {
      const existing = grouped.get(group.message) ?? {
        message: group.message,
        count: 0,
        tests: [],
      };
      existing.count += group.count;
      existing.tests.push(...group.tests);
      grouped.set(group.message, existing);
    }
    if (report.processFailure) {
      processFailures.push(report.processFailure);
    }
  }
  if (options.extraProcessFailures) {
    processFailures.push(...options.extraProcessFailures);
  }
  const processFailure = combineProcessFailures(processFailures);

  const failures = [...grouped.values()].sort((left, right) => {
    if (right.count !== left.count) return right.count - left.count;
    return left.message.localeCompare(right.message);
  });

  const merged: TestReport = {
    schemaVersion: 1,
    command: options.command,
    cwd: options.cwd,
    exitCode: options.exitCode,
    durationMs: options.durationMs,
    summary: {
      passed,
      failed,
      ignored,
      totalResults: passed + failed + ignored,
      uniqueFailures: failures.length,
    },
    failures,
  };
  if (processFailure) merged.processFailure = processFailure;
  return merged;
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const absolute = resolve(path);
  await Deno.mkdir(dirname(absolute), { recursive: true });
  const temp = `${absolute}.${crypto.randomUUID()}.tmp`;
  try {
    await Deno.writeTextFile(temp, text, { createNew: true });
    await Deno.rename(temp, absolute);
  } finally {
    await Deno.remove(temp).catch(() => undefined);
  }
}

function resolveWorkerCount(override?: number): number {
  if (override !== undefined) return override;
  const raw = Deno.env.get('CI_SHARD_WORKERS')?.trim();
  if (!raw) return DEFAULT_SHARD_WORKERS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 16) {
    throw new Error(`Invalid CI_SHARD_WORKERS value: ${raw}`);
  }
  return parsed;
}

/** Execute one measured shard across isolated OS child processes through the structured runner. */
export async function runShard(
  index: number,
  report: string,
  root: string = Deno.cwd(),
  options: RunShardOptions = {},
): Promise<number> {
  if (!Number.isInteger(index) || index < 1) throw new Error(`Invalid shard index: ${index}`);
  const manifest: ShardManifest = JSON.parse(
    await Deno.readTextFile(join(root, '.github/scripts/ci-test-shards.json')),
  );
  const discovered = await discoverTests(root);
  const garnetPaths = await detectGarnetTests(root, discovered);
  const assignment = validateManifest(manifest, discovered, garnetPaths);
  reportTimingDrift(assignment);
  if (index > manifest.shardCount) {
    throw new Error(`Invalid shard index: ${index}`);
  }
  const shardFiles = assignment.files.filter((file) => file.shard === index);
  const files = shardFiles.map((file) => file.path);
  if (files.length === 0) throw new Error(`Empty shard: ${index}`);

  const workerCount = resolveWorkerCount(options.workers);
  const buckets = partitionWorkerBuckets(
    shardFiles,
    workerCount,
    index === GARNET_SHARD_INDEX ? garnetPaths : new Set(),
  );
  console.log(JSON.stringify({
    shard: index,
    workers: buckets.length,
    modules: files.length,
    garnetModules: index === GARNET_SHARD_INDEX
      ? shardFiles.filter((f) => garnetPaths.has(f.path)).length
      : 0,
    files,
  }));

  if (buckets.length === 1) {
    const child = new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-run',
        '.llm/tools/run-deno-test.ts',
        '--output',
        report,
        '--',
        '--allow-all',
        ...buckets[0],
      ],
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn();
    return (await child.status).code;
  }

  const started = performance.now();
  const reportAbsolute = resolve(root, report);
  const workerDir = await Deno.makeTempDir({ prefix: `netscript-shard-${index}-` });
  try {
    const workerResults = await Promise.all(
      buckets.map(async (bucketFiles, workerIdx) => {
        const workerReportPath = join(workerDir, `worker-${workerIdx}.json`);
        const child = new Deno.Command(Deno.execPath(), {
          cwd: root,
          args: [
            'run',
            '--allow-read',
            '--allow-write',
            '--allow-run',
            '.llm/tools/run-deno-test.ts',
            '--output',
            workerReportPath,
            '--',
            '--allow-all',
            ...bucketFiles,
          ],
          stdout: 'inherit',
          stderr: 'inherit',
        }).spawn();
        const status = await child.status;
        let parsed: TestReport | undefined;
        try {
          parsed = JSON.parse(await Deno.readTextFile(workerReportPath)) as TestReport;
        } catch {
          parsed = undefined;
        }
        return { code: status.code, report: parsed, workerIdx };
      }),
    );

    const exitCode = workerResults.find((r) => r.code !== 0)?.code ??
      (workerResults.some((r) => !r.report) ? 1 : 0);
    const validReports: TestReport[] = [];
    const missingReportFailures: ProcessFailure[] = [];
    for (const res of workerResults) {
      if (res.report) {
        validReports.push(res.report);
      } else {
        missingReportFailures.push({
          reason:
            `Shard ${index} worker ${res.workerIdx} exited ${res.code} without emitting a structured test report`,
          stdout: { bytes: 0, sha256: '', tail: '', truncated: false },
          stderr: { bytes: 0, sha256: '', tail: '', truncated: false },
        });
      }
    }

    const canonicalRoot = await Deno.realPath(root).catch(() => resolve(root));
    const merged = mergeTestReports(validReports, {
      command: ['deno', 'test', '--reporter=tap', '--allow-all', ...files],
      cwd: canonicalRoot,
      durationMs: Math.round(performance.now() - started),
      exitCode,
      extraProcessFailures: missingReportFailures,
    });

    await writeAtomic(reportAbsolute, `${JSON.stringify(merged)}\n`);
    console.log(JSON.stringify({ report, workers: buckets.length, summary: merged.summary }));
    return exitCode;
  } finally {
    await Deno.remove(workerDir, { recursive: true }).catch(() => undefined);
  }
}

if (import.meta.main) {
  let indexArg: string | undefined;
  let report: string | undefined;
  let workers: number | undefined;

  for (let i = 0; i < Deno.args.length; i++) {
    const arg = Deno.args[i];
    if (arg === '--report-output') {
      report = Deno.args[++i];
    } else if (arg === '--workers') {
      workers = Number(Deno.args[++i]);
    } else if (!indexArg && !arg.startsWith('-')) {
      indexArg = arg;
    } else {
      throw new Error(
        'Usage: run-ci-test-shard.ts <index> --report-output <path> [--workers <n>]',
      );
    }
  }
  if (!indexArg || !report) {
    throw new Error(
      'Usage: run-ci-test-shard.ts <index> --report-output <path> [--workers <n>]',
    );
  }
  Deno.exit(await runShard(Number(indexArg), report, Deno.cwd(), { workers }));
}
