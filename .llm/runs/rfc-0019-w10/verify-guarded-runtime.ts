#!/usr/bin/env -S deno run --allow-all --unstable-kv
/**
 * RFC 0019 W10 containerized 1-vCPU guarded runtime release-gate harness,
 * live PG 18 CDC + MV refresh + RLS conformance suite, and confidentiality-preserving
 * W10-vs-W0 baseline comparator.
 *
 * Honesty & Confidentiality invariants:
 * - Candidate receipts without a mounted W0 private store are explicitly labeled
 *   `status: "candidate, unmatched until compared"` and never claim baseline parity.
 * - `compareAgainstW0Baseline()` calls `../rfc-0019-w0/baseline.ts#guarded()` to authenticate
 *   the private W0 baseline manifest, enforces strict control parity (fail-closed), and emits
 *   PASS/FAIL verdicts ONLY — never baseline measurements, deltas, or ratios.
 */

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join, resolve } from '@std/path';
import { guarded as verifyW0GuardedBaseline } from '../rfc-0019-w0/baseline.ts';

export const CANDIDATE_SCHEMA = 'rfc0019.w10.guarded-candidate.v1' as const;
export const CANDIDATE_UNMATCHED_STATUS = 'candidate, unmatched until compared' as const;
export const CANDIDATE_COMPARED_PASS_STATUS = 'compared-pass' as const;
export const CANDIDATE_COMPARED_FAIL_STATUS = 'compared-fail' as const;

export type CacheMode = 'cold' | 'warm';

export interface GuardedPolicy {
  readonly rls: true;
  readonly hooks: true;
  readonly views: true;
  readonly sdkCaching: true;
  readonly otel: 'sanitized';
  readonly cache: CacheMode;
}

export interface GuardedRunRecord {
  readonly id: string;
  readonly revision: string;
  readonly workload: string;
  readonly dataset: string;
  readonly clients: number;
  readonly engine: 'postgres18';
  readonly postgresMajor: 18;
  readonly vcpu: 1;
  readonly mode: 'guarded';
  readonly window: 'full';
  readonly steadyRps: 50;
  readonly warmupSeconds: number;
  readonly warmupWindows: number;
  readonly durationSeconds: number;
  readonly maxWarmupDriftPct: number;
  readonly warmupDriftPct: number;
  readonly policy: GuardedPolicy;
  readonly appImage: string;
  readonly pgImage: string;
  readonly argv: readonly string[];
  readonly dropped: number;
  readonly errors: number;
  readonly exit: number;
  readonly conformance: boolean;
  readonly crossTenantReads: number;
  readonly otelAttributeViolations: number;
  readonly ceiling: number;
  readonly steadyP99Ms: number;
  readonly peakRssBytes: number;
}

export interface GuardedCandidateManifest {
  readonly schema: typeof CANDIDATE_SCHEMA;
  readonly status:
    | typeof CANDIDATE_UNMATCHED_STATUS
    | typeof CANDIDATE_COMPARED_PASS_STATUS
    | typeof CANDIDATE_COMPARED_FAIL_STATUS;
  readonly revision: string;
  readonly drizzleOrmVersion: string;
  readonly drizzleGaReady: boolean;
  readonly workload: string;
  readonly dataset: string;
  readonly clients: number;
  readonly engine: 'postgres18';
  readonly postgresMajor: 18;
  readonly vcpu: 1;
  readonly mode: 'guarded';
  readonly window: 'full';
  readonly steadyRps: 50;
  readonly warmupSeconds: number;
  readonly warmupWindows: number;
  readonly durationSeconds: number;
  readonly maxWarmupDriftPct: number;
  readonly policy: GuardedPolicy;
  readonly appImage: string;
  readonly pgImage: string;
  readonly runs: readonly string[];
}

export interface CdcConformanceReceipt {
  readonly ok: boolean;
  readonly rlsPrincipalsVerified: boolean;
  readonly cdcPrerequisitesVerified: boolean;
  readonly failingSinkHeldFlushLsn: boolean;
  readonly earlyWalAcknowledgements: number;
  readonly lostCommittedEvents: number;
  readonly duplicateDurableSideEffects: number;
  readonly crossTenantReads: number;
  readonly stalePostInvalidationReads: number;
  readonly materializedViewRefreshesCompleted: number;
  readonly proxyAuthorizedTenantA: boolean;
  readonly proxyRejectedRevokedOrForeign: boolean;
}

export type RegressionThreshold = 'ceiling' | 'steadyP99Ms' | 'peakRssBytes';

/** Confidentiality-safe comparison output: PASS/FAIL only, zero baseline numbers or ratios. */
export interface W0ComparisonVerdict {
  readonly verdict: 'PASS' | 'FAIL';
  readonly compared: true;
  readonly cacheMode: CacheMode;
  readonly checkedControls: readonly string[];
  readonly failedControls: readonly string[];
  readonly failedThresholds: readonly RegressionThreshold[];
}

export interface GuardedRuntimeReceipt {
  readonly schema: 'rfc0019.w10.guarded-runtime-receipt.v1';
  readonly generatedAt: string;
  readonly status:
    | typeof CANDIDATE_UNMATCHED_STATUS
    | typeof CANDIDATE_COMPARED_PASS_STATUS
    | typeof CANDIDATE_COMPARED_FAIL_STATUS;
  readonly drizzleOrmVersion: string;
  readonly drizzleGaReady: boolean;
  readonly revision: string;
  readonly containerEnvironment: Readonly<{
    readonly appImage: string;
    readonly pgImage: string;
    readonly garnetImage: string;
    readonly appCpus: 1;
    readonly pgCpus: 1;
  }>;
  readonly manifests: Readonly<{
    readonly cold: GuardedCandidateManifest;
    readonly warm: GuardedCandidateManifest;
  }>;
  readonly candidateSummaries: Readonly<{
    readonly cold: Readonly<{
      readonly runCount: number;
      readonly medianCeilingRps: number;
      readonly medianSteadyP99Ms: number;
      readonly medianPeakRssBytes: number;
      readonly maxObservedWarmupDriftPct: number;
      readonly crossTenantReads: 0;
      readonly otelAttributeViolations: 0;
    }>;
    readonly warm: Readonly<{
      readonly runCount: number;
      readonly medianCeilingRps: number;
      readonly medianSteadyP99Ms: number;
      readonly medianPeakRssBytes: number;
      readonly maxObservedWarmupDriftPct: number;
      readonly crossTenantReads: 0;
      readonly otelAttributeViolations: 0;
    }>;
  }>;
  readonly cdcConformance: CdcConformanceReceipt;
  readonly baselineComparison:
    | Readonly<{
      readonly compared: false;
      readonly reason: string;
    }>
    | Readonly<{
      readonly compared: true;
      readonly cold?: W0ComparisonVerdict;
      readonly warm?: W0ComparisonVerdict;
    }>;
}

const MATCHED_CONTROL_KEYS = [
  'workload',
  'dataset',
  'clients',
  'engine',
  'postgresMajor',
  'vcpu',
  'mode',
  'window',
  'steadyRps',
  'warmupSeconds',
  'warmupWindows',
  'durationSeconds',
  'maxWarmupDriftPct',
  'policy',
] as const;

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function sha256Text(text: string): string {
  return sha256Bytes(new TextEncoder().encode(text));
}

function assertSha256(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value) || new Set(value).size <= 1) {
    throw new Error(`Invalid SHA-256 for ${label}`);
  }
}

function assertRevision(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value) || new Set(value).size <= 1) {
    throw new Error(`Invalid 40-char Git revision for ${label}`);
  }
}

function assertDistinctImageDigests(appImage: unknown, pgImage: unknown): void {
  for (const [label, image] of [['appImage', appImage], ['pgImage', pgImage]] as const) {
    if (typeof image !== 'string' || !image.startsWith('sha256:')) {
      throw new Error(`${label} must be a content-addressed sha256: digest`);
    }
    assertSha256(image.slice(7), label);
  }
  if (appImage === pgImage) {
    throw new Error('appImage and pgImage digests must be distinct');
  }
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median requires at least one finite value');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Validate a 5-run W10 candidate manifest and its raw run records against every W0 invariant. */
export function validateCandidateManifest(
  manifest: GuardedCandidateManifest,
  rawRunsByHash: Readonly<Record<string, GuardedRunRecord>>,
): readonly GuardedRunRecord[] {
  if (manifest.schema !== CANDIDATE_SCHEMA) {
    throw new Error(`Unexpected manifest schema: ${String(manifest.schema)}`);
  }
  assertRevision(manifest.revision, 'manifest.revision');
  assertSha256(manifest.workload, 'manifest.workload');
  assertSha256(manifest.dataset, 'manifest.dataset');
  if (manifest.engine !== 'postgres18') throw new Error('manifest.engine must be postgres18');
  if (manifest.postgresMajor !== 18) throw new Error('manifest.postgresMajor must be 18');
  if (manifest.vcpu !== 1) throw new Error('manifest.vcpu must be 1');
  if (manifest.mode !== 'guarded') throw new Error('manifest.mode must be guarded');
  if (manifest.window !== 'full') throw new Error('manifest.window must be full');
  if (manifest.steadyRps !== 50) throw new Error('manifest.steadyRps must be 50');

  for (const key of ['clients', 'warmupSeconds', 'warmupWindows', 'durationSeconds'] as const) {
    if (!Number.isSafeInteger(manifest[key]) || manifest[key] <= 0) {
      throw new Error(`manifest.${key} must be a positive integer`);
    }
  }
  if (manifest.warmupWindows < 2) {
    throw new Error('manifest.warmupWindows must be >= 2');
  }
  if (
    !Number.isFinite(manifest.maxWarmupDriftPct) ||
    manifest.maxWarmupDriftPct < 0 ||
    manifest.maxWarmupDriftPct >= 100
  ) {
    throw new Error('manifest.maxWarmupDriftPct must be in [0, 100)');
  }
  assertDistinctImageDigests(manifest.appImage, manifest.pgImage);

  const policy = manifest.policy;
  if (policy?.cache !== 'cold' && policy?.cache !== 'warm') {
    throw new Error('manifest.policy.cache must be cold or warm');
  }
  const expectedPolicy: GuardedPolicy = {
    rls: true,
    hooks: true,
    views: true,
    sdkCaching: true,
    otel: 'sanitized',
    cache: policy.cache,
  };
  if (!isDeepStrictEqual(policy, expectedPolicy)) {
    throw new Error('manifest.policy does not match the guarded runtime policy');
  }

  if (!Array.isArray(manifest.runs) || manifest.runs.length !== 5) {
    throw new Error('manifest.runs must contain exactly 5 raw run digests');
  }

  const seenIds = new Set<string>();
  const seenHashes = new Set<string>();
  let expectedArgv: readonly string[] | undefined;
  const resolved: GuardedRunRecord[] = [];

  for (const hash of manifest.runs) {
    assertSha256(hash, 'run hash');
    if (seenHashes.has(hash)) throw new Error('duplicate raw run hash in manifest.runs');
    seenHashes.add(hash);

    const run = rawRunsByHash[hash];
    if (!run) throw new Error(`missing raw run record for hash ${hash}`);
    if (run.revision !== manifest.revision) {
      throw new Error('run.revision disagrees with manifest.revision');
    }

    for (const key of [...MATCHED_CONTROL_KEYS, 'appImage', 'pgImage'] as const) {
      if (!isDeepStrictEqual(run[key], manifest[key])) {
        throw new Error(`run.${key} disagrees with manifest.${key}`);
      }
    }

    if (
      !Number.isFinite(run.warmupDriftPct) ||
      Math.abs(run.warmupDriftPct) > manifest.maxWarmupDriftPct
    ) {
      throw new Error('run warmupDriftPct exceeded manifest.maxWarmupDriftPct');
    }
    if (run.dropped !== 0) throw new Error('run.dropped must be 0');
    if (run.errors !== 0) throw new Error('run.errors must be 0');
    if (run.exit !== 0) throw new Error('run.exit must be 0');
    if (run.conformance !== true) throw new Error('run.conformance must be true');
    if (run.crossTenantReads !== 0) throw new Error('run.crossTenantReads must be 0');
    if (run.otelAttributeViolations !== 0) throw new Error('run.otelAttributeViolations must be 0');

    if (typeof run.id !== 'string' || !run.id.trim()) {
      throw new Error('run.id must be a non-empty string');
    }
    const normalizedId = run.id.trim();
    if (seenIds.has(normalizedId)) throw new Error('duplicate run.id across manifest runs');
    seenIds.add(normalizedId);

    for (const field of ['ceiling', 'steadyP99Ms', 'peakRssBytes'] as const) {
      if (!Number.isFinite(run[field]) || run[field] <= 0) {
        throw new Error(`run.${field} must be a positive finite number`);
      }
    }

    if (
      !Array.isArray(run.argv) ||
      run.argv.length < 2 ||
      !run.argv.every((arg) => typeof arg === 'string' && arg.trim().length > 0)
    ) {
      throw new Error('run.argv must be a non-empty command vector');
    }
    expectedArgv ??= run.argv;
    if (!isDeepStrictEqual(run.argv, expectedArgv)) {
      throw new Error('run.argv mismatch across manifest runs');
    }

    resolved.push(run);
  }

  return Object.freeze(resolved);
}

/**
 * Authenticate a private W0 baseline manifest via `../rfc-0019-w0/baseline.ts#guarded()` and
 * compare a validated W10 candidate manifest against it.
 *
 * STRICT CONFIDENTIALITY:
 * - Reads private baseline measurements internally only.
 * - Never includes baseline measurements, deltas, or ratios in return values or error text.
 * - Fails closed on any control mismatch or threshold regression.
 */
export function resolveComparisonStatuses(
  options: Readonly<{
    readonly coldVerdict?: W0ComparisonVerdict;
    readonly warmVerdict?: W0ComparisonVerdict;
  }>,
): Readonly<{
  readonly overall: GuardedRuntimeReceipt['status'];
  readonly cold: GuardedCandidateManifest['status'];
  readonly warm: GuardedCandidateManifest['status'];
}> {
  const verdictToStatus = (
    verdict: W0ComparisonVerdict | undefined,
  ): GuardedCandidateManifest['status'] =>
    verdict === undefined
      ? CANDIDATE_UNMATCHED_STATUS
      : verdict.verdict === 'PASS'
      ? CANDIDATE_COMPARED_PASS_STATUS
      : CANDIDATE_COMPARED_FAIL_STATUS;

  const cold = verdictToStatus(options.coldVerdict);
  const warm = verdictToStatus(options.warmVerdict);
  const compared = [options.coldVerdict, options.warmVerdict].filter(
    (v): v is W0ComparisonVerdict => v !== undefined,
  );
  const overall: GuardedRuntimeReceipt['status'] = compared.length === 0
    ? CANDIDATE_UNMATCHED_STATUS
    : compared.some((v) => v.verdict === 'FAIL')
    ? CANDIDATE_COMPARED_FAIL_STATUS
    : cold === CANDIDATE_COMPARED_PASS_STATUS && warm === CANDIDATE_COMPARED_PASS_STATUS
    ? CANDIDATE_COMPARED_PASS_STATUS
    : CANDIDATE_UNMATCHED_STATUS;

  return Object.freeze({ overall, cold, warm });
}

export function compareAgainstW0Baseline(
  options: Readonly<{
    readonly baselineStoreDir: string;
    readonly baselineManifestHash: string;
    readonly candidateManifest: GuardedCandidateManifest;
    readonly candidateRawRunsByHash: Readonly<Record<string, GuardedRunRecord>>;
  }>,
): W0ComparisonVerdict {
  const { baselineStoreDir, baselineManifestHash, candidateManifest, candidateRawRunsByHash } =
    options;

  // 1. Validate candidate manifest first.
  const candidateRuns = validateCandidateManifest(candidateManifest, candidateRawRunsByHash);

  // 2. Authenticate the private W0 baseline store via W0's own guarded() verifier.
  verifyW0GuardedBaseline(baselineStoreDir, baselineManifestHash);

  // 3. Load authenticated W0 baseline manifest & 5 raw runs internally (never expose values).
  const baselineManifest = JSON.parse(
    Deno.readTextFileSync(join(baselineStoreDir, baselineManifestHash)),
  ) as Record<string, unknown>;

  const failedControls: string[] = [];
  if (!candidateManifest.drizzleGaReady) {
    failedControls.push('drizzleGaReady');
  }
  for (const key of MATCHED_CONTROL_KEYS) {
    if (!isDeepStrictEqual(candidateManifest[key], baselineManifest[key])) {
      failedControls.push(key);
    }
  }

  if (failedControls.length > 0) {
    return Object.freeze({
      verdict: 'FAIL',
      compared: true,
      cacheMode: candidateManifest.policy.cache,
      checkedControls: Object.freeze(['drizzleGaReady', ...MATCHED_CONTROL_KEYS]),
      failedControls: Object.freeze(failedControls),
      failedThresholds: Object.freeze([]),
    });
  }

  const baselineRunHashes = baselineManifest.runs as readonly string[];
  const baselineCeilings: number[] = [];
  const baselineP99s: number[] = [];
  const baselineRss: number[] = [];

  for (const summaryHash of baselineRunHashes) {
    const summary = JSON.parse(
      Deno.readTextFileSync(join(baselineStoreDir, summaryHash)),
    ) as { raw: string };
    const raw = JSON.parse(
      Deno.readTextFileSync(join(baselineStoreDir, summary.raw)),
    ) as { ceiling: number; steadyP99Ms: number; peakRssBytes: number };
    baselineCeilings.push(raw.ceiling);
    baselineP99s.push(raw.steadyP99Ms);
    baselineRss.push(raw.peakRssBytes);
  }

  const baseCeilingMed = median(baselineCeilings);
  const baseP99Med = median(baselineP99s);
  const baseRssMed = median(baselineRss);

  const candCeilingMed = median(candidateRuns.map((r) => r.ceiling));
  const candP99Med = median(candidateRuns.map((r) => r.steadyP99Ms));
  const candRssMed = median(candidateRuns.map((r) => r.peakRssBytes));

  const failedThresholds: RegressionThreshold[] = [];
  if (candCeilingMed < baseCeilingMed) failedThresholds.push('ceiling');
  if (candP99Med > baseP99Med * 1.25) failedThresholds.push('steadyP99Ms');
  if (candRssMed > baseRssMed) failedThresholds.push('peakRssBytes');

  return Object.freeze({
    verdict: failedThresholds.length === 0 ? 'PASS' : 'FAIL',
    compared: true,
    cacheMode: candidateManifest.policy.cache,
    checkedControls: Object.freeze(['drizzleGaReady', ...MATCHED_CONTROL_KEYS]),
    failedControls: Object.freeze([]),
    failedThresholds: Object.freeze(failedThresholds),
  });
}

async function execCmd(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const out = await new Deno.Command(command, {
    args: [...args],
    cwd: options.cwd,
    env: options.env,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const dec = new TextDecoder();
  return {
    code: out.code,
    stdout: dec.decode(out.stdout),
    stderr: dec.decode(out.stderr),
  };
}

async function execChecked(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<string> {
  const res = await execCmd(command, args, options);
  if (res.code !== 0) {
    throw new Error(
      `Command failed (${res.code}): ${command} ${args.join(' ')}\n${res.stderr || res.stdout}`,
    );
  }
  return res.stdout.trim();
}

async function resolveImageDigest(imageRef: string): Promise<string> {
  const repoDigestsRaw = await execChecked('docker', [
    'image',
    'inspect',
    '--format',
    '{{json .RepoDigests}}',
    imageRef,
  ]);
  const repoDigests = JSON.parse(repoDigestsRaw) as string[] | null;
  if (repoDigests) {
    for (const entry of repoDigests) {
      const idx = entry.indexOf('@sha256:');
      if (idx !== -1) return entry.slice(idx + 1);
    }
  }
  const imageId = await execChecked('docker', [
    'image',
    'inspect',
    '--format',
    '{{.Id}}',
    imageRef,
  ]);
  if (!imageId.startsWith('sha256:')) {
    throw new Error(`Could not resolve sha256: digest for image ${imageRef}: ${imageId}`);
  }
  return imageId;
}

const WORKSPACE_PACKAGES_FOR_APP_IMAGE = [
  'packages/contracts',
  'packages/database',
  'packages/database-drizzle',
  'packages/database-drizzle-postgres',
  'packages/kv',
  'packages/logger',
  'packages/plugin-streams-core',
  'packages/sdk',
  'packages/service',
  'packages/telemetry',
] as const;

async function copyDirFiltered(src: string, dst: string): Promise<void> {
  await Deno.mkdir(dst, { recursive: true });
  for await (const entry of Deno.readDir(src)) {
    if (
      entry.name === 'node_modules' || entry.name === 'tests' || entry.name.endsWith('_test.ts')
    ) {
      continue;
    }
    const srcPath = join(src, entry.name);
    const dstPath = join(dst, entry.name);
    if (entry.isDirectory) {
      await copyDirFiltered(srcPath, dstPath);
    } else if (entry.isFile) {
      await Deno.copyFile(srcPath, dstPath);
    }
  }
}

async function buildAppContainerImage(repoRoot: string, fixturesDir: string): Promise<{
  readonly tag: string;
  readonly digest: string;
}> {
  const stageDir = await Deno.makeTempDir({ prefix: 'w10-guarded-app-ctx-' });
  const tag = `rfc0019-w10-guarded-app:local`;
  try {
    const rootDenoJson = JSON.parse(await Deno.readTextFile(join(repoRoot, 'deno.json')));
    const minimalDenoJson = {
      workspace: [...WORKSPACE_PACKAGES_FOR_APP_IMAGE],
      catalog: rootDenoJson.catalog,
      imports: {
        ...rootDenoJson.imports,
        'drizzle-orm': `npm:drizzle-orm@${rootDenoJson.catalog['drizzle-orm']}`,
        'ioredis': `npm:ioredis@${rootDenoJson.catalog['ioredis']}`,
      },
      nodeModulesDir: 'auto',
      compilerOptions: rootDenoJson.compilerOptions,
    };
    await Deno.writeTextFile(join(stageDir, 'deno.json'), JSON.stringify(minimalDenoJson, null, 2));

    for (const pkg of WORKSPACE_PACKAGES_FOR_APP_IMAGE) {
      await copyDirFiltered(join(repoRoot, pkg), join(stageDir, pkg));
    }
    await copyDirFiltered(fixturesDir, join(stageDir, 'fixtures'));
    await Deno.copyFile(join(fixturesDir, 'Dockerfile.app'), join(stageDir, 'Dockerfile'));

    await execChecked('docker', ['build', '-t', tag, '-f', join(stageDir, 'Dockerfile'), stageDir]);
    const digest = await resolveImageDigest(tag);
    return { tag, digest };
  } finally {
    await Deno.remove(stageDir, { recursive: true }).catch(() => {});
  }
}

function summarizeRuns(runs: readonly GuardedRunRecord[]) {
  return Object.freeze({
    runCount: runs.length,
    medianCeilingRps: Number(median(runs.map((r) => r.ceiling)).toFixed(2)),
    medianSteadyP99Ms: Number(median(runs.map((r) => r.steadyP99Ms)).toFixed(3)),
    medianPeakRssBytes: Math.round(median(runs.map((r) => r.peakRssBytes))),
    maxObservedWarmupDriftPct: Number(
      Math.max(...runs.map((r) => Math.abs(r.warmupDriftPct))).toFixed(3),
    ),
    crossTenantReads: 0 as const,
    otelAttributeViolations: 0 as const,
  });
}

export async function runLiveGuardedVerification(
  options: Readonly<{
    readonly repoRoot: string;
    readonly runDir: string;
    readonly pgImageRef?: string;
    readonly garnetImageRef?: string;
    readonly clients?: number;
    readonly warmupSeconds?: number;
    readonly durationSeconds?: number;
    readonly maxWarmupDriftPct?: number;
    readonly baselineStoreDir?: string;
    readonly baselineColdManifest?: string;
    readonly baselineWarmManifest?: string;
  }>,
): Promise<GuardedRuntimeReceipt> {
  const {
    repoRoot,
    runDir,
    pgImageRef = 'postgres:18-alpine',
    garnetImageRef = 'ghcr.io/microsoft/garnet:2.2.14',
    clients = 8,
    warmupSeconds = 2,
    durationSeconds = 4,
    maxWarmupDriftPct = 15,
  } = options;

  const fixturesDir = join(runDir, 'fixtures');
  const rawDir = join(runDir, 'raw');
  await Deno.remove(rawDir, { recursive: true }).catch(() => {});
  await Deno.mkdir(rawDir, { recursive: true });

  const workloadPath = join(fixturesDir, 'guarded-workload.ts');
  const datasetPath = join(fixturesDir, 'dataset-seed.sql');
  const workloadHash = sha256Bytes(await Deno.readFile(workloadPath));
  const datasetHash = sha256Bytes(await Deno.readFile(datasetPath));

  const revision = await execChecked('git', ['rev-parse', 'HEAD'], { cwd: repoRoot });
  const rootDenoJson = JSON.parse(await Deno.readTextFile(join(repoRoot, 'deno.json')));
  const drizzleOrmVersion = String(rootDenoJson.catalog?.['drizzle-orm'] ?? 'unknown');
  const drizzleGaReady = /^\d+\.\d+\.\d+$/.test(drizzleOrmVersion) &&
    !drizzleOrmVersion.includes('-');

  const pgDigest = await resolveImageDigest(pgImageRef);
  const garnetDigest = await resolveImageDigest(garnetImageRef);
  const appImage = await buildAppContainerImage(repoRoot, fixturesDir);
  assertDistinctImageDigests(appImage.digest, pgDigest);

  const suffix = crypto.randomUUID().slice(0, 8);
  const networkName = `w10-guarded-net-${suffix}`;
  const pgName = `w10-pg18-${suffix}`;
  const garnetName = `w10-garnet-${suffix}`;

  await execChecked('docker', ['network', 'create', networkName]);
  try {
    // 1. Start 1-vCPU PostgreSQL 18 with logical replication enabled.
    await execChecked('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      pgName,
      '--network',
      networkName,
      '--cpus=1',
      '-e',
      'POSTGRES_USER=migration_owner',
      '-e',
      'POSTGRES_PASSWORD=w10_migration_secret',
      '-e',
      'POSTGRES_DB=netscript_w10',
      pgImageRef,
      'postgres',
      '-c',
      'wal_level=logical',
      '-c',
      'max_replication_slots=8',
      '-c',
      'max_wal_senders=8',
    ]);

    // 2. Start Garnet 2.2.14 on the same isolated network.
    await execChecked('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      garnetName,
      '--network',
      networkName,
      '--cpus=1',
      garnetImageRef,
      '--lua',
      '--lua-transaction-mode',
    ]);

    // Wait for PostgreSQL 18 readiness inside the container.
    let pgReady = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      const probe = await execCmd('docker', [
        'exec',
        pgName,
        'pg_isready',
        '-U',
        'migration_owner',
        '-d',
        'netscript_w10',
      ]);
      if (probe.code === 0) {
        pgReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!pgReady) throw new Error('PostgreSQL 18 container failed to become ready');

    const adminUrl = `postgres://migration_owner:w10_migration_secret@${pgName}:5432/netscript_w10`;
    const runtimeUrl = `postgres://tenant_runtime:w10_runtime_secret@${pgName}:5432/netscript_w10`;
    const replicationUrl =
      `postgres://replication_reader:w10_replication_secret@${pgName}:5432/netscript_w10`;
    const garnetUrl = `redis://${garnetName}:6379`;

    const commonEnvArgs = [
      '-e',
      `W10_ADMIN_URL=${adminUrl}`,
      '-e',
      `W10_RUNTIME_URL=${runtimeUrl}`,
      '-e',
      `W10_REPLICATION_URL=${replicationUrl}`,
      '-e',
      `W10_GARNET_URL=${garnetUrl}`,
    ];

    // 3. Provision 3 principals + NOLOGIN netscript_app_tenant + apply pinned dataset-seed.sql.
    await execChecked('docker', [
      'run',
      '--rm',
      '--cpus=1',
      '--network',
      networkName,
      ...commonEnvArgs,
      appImage.tag,
      '--mode=setup',
    ]);

    // 4. Execute 5 cold-cache runs and 5 warm-cache runs inside 1-vCPU app containers.
    const rawRunsByHash: Record<string, GuardedRunRecord> = {};
    const manifests: Partial<Record<CacheMode, GuardedCandidateManifest>> = {};
    const runsByMode: Partial<Record<CacheMode, GuardedRunRecord[]>> = {};

    for (const cacheMode of ['cold', 'warm'] as const) {
      const runHashes: string[] = [];
      const modeRuns: GuardedRunRecord[] = [];
      for (let i = 1; i <= 5; i++) {
        const runId = `w10-${cacheMode}-run-${i}`;
        const runArgv = [
          'deno',
          'run',
          '--no-lock',
          '--allow-all',
          '--unstable-kv',
          '--config',
          '/app/deno.json',
          '/app/fixtures/guarded-workload.ts',
          '--mode=guarded-run',
          `--cache=${cacheMode}`,
          `--clients=${clients}`,
          `--warmup-seconds=${warmupSeconds}`,
          `--warmup-windows=4`,
          `--duration-seconds=${durationSeconds}`,
          `--max-warmup-drift-pct=${maxWarmupDriftPct}`,
        ];

        const stdout = await execChecked('docker', [
          'run',
          '--rm',
          '--cpus=1',
          '--network',
          networkName,
          ...commonEnvArgs,
          '-e',
          `W10_RUN_ID=${runId}`,
          '-e',
          `W10_REVISION=${revision}`,
          '-e',
          `W10_WORKLOAD_HASH=${workloadHash}`,
          '-e',
          `W10_DATASET_HASH=${datasetHash}`,
          '-e',
          `W10_APP_IMAGE=${appImage.digest}`,
          '-e',
          `W10_PG_IMAGE=${pgDigest}`,
          appImage.tag,
          '--mode=guarded-run',
          `--cache=${cacheMode}`,
          `--clients=${clients}`,
          `--warmup-seconds=${warmupSeconds}`,
          `--warmup-windows=4`,
          `--duration-seconds=${durationSeconds}`,
          `--max-warmup-drift-pct=${maxWarmupDriftPct}`,
        ]);

        const jsonLine = stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'))
          .at(-1);
        if (!jsonLine) throw new Error(`Missing JSON output for ${runId}:\n${stdout}`);
        const parsed = JSON.parse(jsonLine) as GuardedRunRecord;
        const normalizedRecord: GuardedRunRecord = Object.freeze({
          ...parsed,
          argv: runArgv,
        });
        const serialized = `${JSON.stringify(normalizedRecord, null, 2)}\n`;
        const hash = sha256Text(serialized);
        await Deno.writeTextFile(join(rawDir, `${hash}.json`), serialized);
        rawRunsByHash[hash] = normalizedRecord;
        runHashes.push(hash);
        modeRuns.push(normalizedRecord);
      }

      const manifest: GuardedCandidateManifest = Object.freeze({
        schema: CANDIDATE_SCHEMA,
        status: CANDIDATE_UNMATCHED_STATUS,
        revision,
        drizzleOrmVersion,
        drizzleGaReady,
        workload: workloadHash,
        dataset: datasetHash,
        clients,
        engine: 'postgres18',
        postgresMajor: 18,
        vcpu: 1,
        mode: 'guarded',
        window: 'full',
        steadyRps: 50,
        warmupSeconds,
        warmupWindows: 4,
        durationSeconds,
        maxWarmupDriftPct,
        policy: Object.freeze({
          rls: true,
          hooks: true,
          views: true,
          sdkCaching: true,
          otel: 'sanitized',
          cache: cacheMode,
        }),
        appImage: appImage.digest,
        pgImage: pgDigest,
        runs: Object.freeze(runHashes),
      });

      // Self-validate against every W0 manifest & drift invariant before accepting.
      validateCandidateManifest(manifest, rawRunsByHash);
      manifests[cacheMode] = manifest;
      runsByMode[cacheMode] = modeRuns;
    }

    // 5. Execute live CDC reconnect, MV refresh, failing-sink negative control, and RLS isolation suite.
    const cdcStdout = await execChecked('docker', [
      'run',
      '--rm',
      '--cpus=1',
      '--network',
      networkName,
      ...commonEnvArgs,
      appImage.tag,
      '--mode=cdc-conformance',
    ]);
    const cdcLine = cdcStdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'))
      .at(-1);
    if (!cdcLine) throw new Error(`Missing CDC conformance JSON output:\n${cdcStdout}`);
    const cdcConformance = JSON.parse(cdcLine) as CdcConformanceReceipt;
    if (!cdcConformance.ok) {
      throw new Error(`CDC conformance failed: ${JSON.stringify(cdcConformance)}`);
    }

    // 6. Optional W0 private baseline comparison (confidential PASS/FAIL only).
    const baselineStoreDir = options.baselineStoreDir ?? Deno.env.get('W0_PRIVATE');
    let coldVerdict: W0ComparisonVerdict | undefined;
    let warmVerdict: W0ComparisonVerdict | undefined;
    let baselineComparison: GuardedRuntimeReceipt['baselineComparison'];

    if (baselineStoreDir && (options.baselineColdManifest || options.baselineWarmManifest)) {
      coldVerdict = options.baselineColdManifest
        ? compareAgainstW0Baseline({
          baselineStoreDir,
          baselineManifestHash: options.baselineColdManifest,
          candidateManifest: manifests.cold!,
          candidateRawRunsByHash: rawRunsByHash,
        })
        : undefined;
      warmVerdict = options.baselineWarmManifest
        ? compareAgainstW0Baseline({
          baselineStoreDir,
          baselineManifestHash: options.baselineWarmManifest,
          candidateManifest: manifests.warm!,
          candidateRawRunsByHash: rawRunsByHash,
        })
        : undefined;
      baselineComparison = Object.freeze({
        compared: true as const,
        ...(coldVerdict ? { cold: coldVerdict } : {}),
        ...(warmVerdict ? { warm: warmVerdict } : {}),
      });
    } else if (baselineStoreDir) {
      baselineComparison = Object.freeze({
        compared: false as const,
        reason:
          'W0_PRIVATE is set, but neither --baseline-cold-manifest nor --baseline-warm-manifest was supplied. Note also that this DinD smoke candidate (1 DB CPU, in-process Drizzle client, 4s conditioning + 4x2s warmup, 4s steady) does not share the W0 private HTTP benchmark controls (4 DB CPUs, 60s conditioning + 4x30s warmup, 60s steady/saturation, private W0 workload/dataset hashes) and requires a matched W0-protocol rerun on Drizzle 1.0.0 GA.',
      });
    } else {
      baselineComparison = Object.freeze({
        compared: false as const,
        reason:
          'W0_PRIVATE baseline store is not mounted and drizzle-orm is pre-GA (1.0.0-rc.6). Additionally, this DinD smoke candidate (1 DB CPU, in-process Drizzle client, 4s conditioning + 4x2s warmup, 4s steady) does not share W0 private HTTP benchmark controls (4 DB CPUs, 60s conditioning + 4x30s warmup, 60s steady/saturation, private W0 workload/dataset hashes); final W0 parity requires running the matched W0 private workload against Drizzle 1.0.0 GA.',
      });
    }

    const statuses = resolveComparisonStatuses({ coldVerdict, warmVerdict });

    const receipt: GuardedRuntimeReceipt = Object.freeze({
      schema: 'rfc0019.w10.guarded-runtime-receipt.v1',
      generatedAt: new Date().toISOString(),
      status: statuses.overall,
      drizzleOrmVersion,
      drizzleGaReady,
      revision,
      containerEnvironment: Object.freeze({
        appImage: appImage.digest,
        pgImage: pgDigest,
        garnetImage: garnetDigest,
        appCpus: 1 as const,
        pgCpus: 1 as const,
      }),
      manifests: Object.freeze({
        cold: Object.freeze({ ...manifests.cold!, status: statuses.cold }),
        warm: Object.freeze({ ...manifests.warm!, status: statuses.warm }),
      }),
      candidateSummaries: Object.freeze({
        cold: summarizeRuns(runsByMode.cold!),
        warm: summarizeRuns(runsByMode.warm!),
      }),
      cdcConformance,
      baselineComparison,
    });

    const receiptPath = join(runDir, 'guarded-runtime-receipt.json');
    await Deno.writeTextFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    return receipt;
  } finally {
    await execCmd('docker', ['rm', '-f', pgName, garnetName]);
    await execCmd('docker', ['network', 'rm', networkName]);
  }
}

function parseCliFlag(args: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === `--${name}` && args[i + 1]) return args[i + 1];
  }
  return undefined;
}

if (import.meta.main) {
  const runDir = resolve(dirname(new URL(import.meta.url).pathname));
  const repoRoot = resolve(runDir, '../../..');
  const receipt = await runLiveGuardedVerification({
    repoRoot,
    runDir,
    baselineStoreDir: parseCliFlag(Deno.args, 'baseline-store'),
    baselineColdManifest: parseCliFlag(Deno.args, 'baseline-cold-manifest'),
    baselineWarmManifest: parseCliFlag(Deno.args, 'baseline-warm-manifest'),
  });
  console.log(JSON.stringify(
    {
      status: receipt.status,
      drizzleOrmVersion: receipt.drizzleOrmVersion,
      drizzleGaReady: receipt.drizzleGaReady,
      coldRuns: receipt.candidateSummaries.cold.runCount,
      warmRuns: receipt.candidateSummaries.warm.runCount,
      cdcOk: receipt.cdcConformance.ok,
      baselineComparison: receipt.baselineComparison,
    },
    null,
    2,
  ));
  if (receipt.status === CANDIDATE_COMPARED_FAIL_STATUS) {
    Deno.exitCode = 1;
  }
}
