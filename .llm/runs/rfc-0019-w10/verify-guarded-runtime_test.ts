import { assert, assertEquals, assertFalse, assertThrows } from '@std/assert';
import { dirname, join, resolve } from '@std/path';
import { pinnedMain } from '../rfc-0019-w0/evidence.ts';
import {
  CANDIDATE_COMPARED_FAIL_STATUS,
  CANDIDATE_COMPARED_PASS_STATUS,
  CANDIDATE_SCHEMA,
  CANDIDATE_UNMATCHED_STATUS,
  compareAgainstW0Baseline,
  type GuardedCandidateManifest,
  type GuardedRunRecord,
  type GuardedRuntimeReceipt,
  resolveComparisonStatuses,
  sha256Bytes,
  sha256Text,
  validateCandidateManifest,
} from './verify-guarded-runtime.ts';

// Distinct synthetic sentinel baseline figures that MUST NEVER appear in comparator output.
const SENTINEL_CEILING = 777777;
const SENTINEL_P99_MS = 42.1234;
const SENTINEL_RSS_BYTES = 134217728;

const CANDIDATE_REV = '1234567890abcdef1234567890abcdef12345678';
const APP_IMG = `sha256:${'1a'.repeat(32)}`;
const PG_IMG = `sha256:${'2b'.repeat(32)}`;
const BASE_APP_IMG = `sha256:${'3c'.repeat(32)}`;
const BASE_PG_IMG = `sha256:${'4d'.repeat(32)}`;

async function writeContentAddressed(dir: string, content: string): Promise<string> {
  const hash = sha256Text(content);
  await Deno.writeTextFile(join(dir, hash), content);
  return hash;
}

async function createSyntheticW0Store(
  cacheMode: 'cold' | 'warm',
  overrides: {
    clients?: number;
    durationSeconds?: number;
    maxWarmupDriftPct?: number;
    ceiling?: number;
    steadyP99Ms?: number;
    peakRssBytes?: number;
  } = {},
): Promise<{
  storeDir: string;
  manifestHash: string;
  workloadHash: string;
  datasetHash: string;
}> {
  const storeDir = await Deno.makeTempDir({ prefix: 'w10-w0-synth-' });
  const workloadHash = await writeContentAddressed(storeDir, '// synthetic workload\n');
  const datasetHash = await writeContentAddressed(storeDir, '-- synthetic dataset\n');

  const clients = overrides.clients ?? 8;
  const durationSeconds = overrides.durationSeconds ?? 4;
  const maxWarmupDriftPct = overrides.maxWarmupDriftPct ?? 35;
  const baseCeiling = overrides.ceiling ?? SENTINEL_CEILING;
  const baseP99 = overrides.steadyP99Ms ?? SENTINEL_P99_MS;
  const baseRss = overrides.peakRssBytes ?? SENTINEL_RSS_BYTES;

  const policy = {
    rls: true,
    hooks: true,
    views: true,
    sdkCaching: true,
    otel: 'sanitized',
    cache: cacheMode,
  };

  const runSummaryHashes: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const rawRun = {
      id: `w0-${cacheMode}-run-${i}`,
      revision: pinnedMain,
      workload: workloadHash,
      dataset: datasetHash,
      clients,
      engine: 'postgres18',
      postgresMajor: 18,
      vcpu: 1,
      mode: 'guarded',
      window: 'full',
      steadyRps: 50,
      warmupSeconds: 2,
      warmupWindows: 2,
      durationSeconds,
      maxWarmupDriftPct,
      warmupDriftPct: 1.5,
      policy,
      appImage: BASE_APP_IMG,
      pgImage: BASE_PG_IMG,
      argv: ['deno', 'run', 'bench.ts', `--cache=${cacheMode}`],
      dropped: 0,
      errors: 0,
      exit: 0,
      conformance: true,
      ceiling: baseCeiling,
      steadyP99Ms: baseP99,
      peakRssBytes: baseRss,
    };
    const rawHash = await writeContentAddressed(storeDir, JSON.stringify(rawRun));
    const summaryHash = await writeContentAddressed(
      storeDir,
      JSON.stringify({ ...rawRun, raw: rawHash }),
    );
    runSummaryHashes.push(summaryHash);
  }

  const manifest = {
    baseline: pinnedMain,
    workload: workloadHash,
    dataset: datasetHash,
    clients,
    engine: 'postgres18',
    postgresMajor: 18,
    vcpu: 1,
    mode: 'guarded',
    window: 'full',
    steadyRps: 50,
    warmupSeconds: 2,
    warmupWindows: 2,
    durationSeconds,
    maxWarmupDriftPct,
    policy,
    appImage: BASE_APP_IMG,
    pgImage: BASE_PG_IMG,
    runs: runSummaryHashes,
  };
  const manifestHash = await writeContentAddressed(storeDir, JSON.stringify(manifest));
  return { storeDir, manifestHash, workloadHash, datasetHash };
}

function buildCandidate(params: {
  workloadHash: string;
  datasetHash: string;
  cacheMode: 'cold' | 'warm';
  clients?: number;
  durationSeconds?: number;
  maxWarmupDriftPct?: number;
  warmupDriftPct?: number;
  ceiling?: number;
  steadyP99Ms?: number;
  peakRssBytes?: number;
  appImage?: string;
  pgImage?: string;
  crossTenantReads?: number;
  otelAttributeViolations?: number;
  drizzleGaReady?: boolean;
}): {
  manifest: GuardedCandidateManifest;
  rawRunsByHash: Record<string, GuardedRunRecord>;
} {
  const clients = params.clients ?? 8;
  const durationSeconds = params.durationSeconds ?? 4;
  const maxWarmupDriftPct = params.maxWarmupDriftPct ?? 35;
  const appImage = params.appImage ?? APP_IMG;
  const pgImage = params.pgImage ?? PG_IMG;
  const drizzleGaReady = params.drizzleGaReady ?? true;

  const policy = {
    rls: true as const,
    hooks: true as const,
    views: true as const,
    sdkCaching: true as const,
    otel: 'sanitized' as const,
    cache: params.cacheMode,
  };

  const rawRunsByHash: Record<string, GuardedRunRecord> = {};
  const runHashes: string[] = [];

  for (let i = 1; i <= 5; i++) {
    const run: GuardedRunRecord = {
      id: `w10-${params.cacheMode}-run-${i}`,
      revision: CANDIDATE_REV,
      workload: params.workloadHash,
      dataset: params.datasetHash,
      clients,
      engine: 'postgres18',
      postgresMajor: 18,
      vcpu: 1,
      mode: 'guarded',
      window: 'full',
      steadyRps: 50,
      warmupSeconds: 2,
      warmupWindows: 2,
      durationSeconds,
      maxWarmupDriftPct,
      warmupDriftPct: params.warmupDriftPct ?? 2.0,
      policy,
      appImage,
      pgImage,
      argv: ['deno', 'run', 'guarded-workload.ts', `--cache=${params.cacheMode}`],
      dropped: 0,
      errors: 0,
      exit: 0,
      conformance: true,
      crossTenantReads: params.crossTenantReads ?? 0,
      otelAttributeViolations: params.otelAttributeViolations ?? 0,
      ceiling: params.ceiling ?? SENTINEL_CEILING + 10_000,
      steadyP99Ms: params.steadyP99Ms ?? SENTINEL_P99_MS * 1.1,
      peakRssBytes: params.peakRssBytes ?? SENTINEL_RSS_BYTES - 1024,
    };
    const hash = sha256Text(JSON.stringify(run));
    rawRunsByHash[hash] = run;
    runHashes.push(hash);
  }

  const manifest: GuardedCandidateManifest = {
    schema: CANDIDATE_SCHEMA,
    status: CANDIDATE_UNMATCHED_STATUS,
    revision: CANDIDATE_REV,
    drizzleOrmVersion: drizzleGaReady ? '1.0.0' : '1.0.0-rc.6',
    drizzleGaReady,
    workload: params.workloadHash,
    dataset: params.datasetHash,
    clients,
    engine: 'postgres18',
    postgresMajor: 18,
    vcpu: 1,
    mode: 'guarded',
    window: 'full',
    steadyRps: 50,
    warmupSeconds: 2,
    warmupWindows: 2,
    durationSeconds,
    maxWarmupDriftPct,
    policy,
    appImage,
    pgImage,
    runs: runHashes,
  };

  return { manifest, rawRunsByHash };
}

function assertConfidentialOutput(verdict: unknown): void {
  const text = JSON.stringify(verdict);
  assertFalse(text.includes(String(SENTINEL_CEILING)), 'leaked baseline ceiling');
  assertFalse(text.includes(String(SENTINEL_P99_MS)), 'leaked baseline steadyP99Ms');
  assertFalse(text.includes(String(SENTINEL_RSS_BYTES)), 'leaked baseline peakRssBytes');
  assertFalse(/\bratio\b/i.test(text), 'leaked ratio field');
  assertFalse(/\bdelta\b/i.test(text), 'leaked delta field');
  assertFalse(text.includes('baseline'), 'leaked baseline field');
  assertEquals(
    Object.keys(verdict as Record<string, unknown>).sort(),
    ['cacheMode', 'checkedControls', 'compared', 'failedControls', 'failedThresholds', 'verdict'],
  );
}

Deno.test('validateCandidateManifest enforces warmupDriftPct, distinct digests, RLS isolation, and OTel sanitization', () => {
  const workloadHash = sha256Text('w');
  const datasetHash = sha256Text('d');

  // Valid candidate passes.
  const valid = buildCandidate({ workloadHash, datasetHash, cacheMode: 'warm' });
  assertEquals(validateCandidateManifest(valid.manifest, valid.rawRunsByHash).length, 5);

  // Warmup drift exceeding maxWarmupDriftPct fails closed.
  const badDrift = buildCandidate({
    workloadHash,
    datasetHash,
    cacheMode: 'warm',
    maxWarmupDriftPct: 10,
    warmupDriftPct: 10.5,
  });
  assertThrows(
    () => validateCandidateManifest(badDrift.manifest, badDrift.rawRunsByHash),
    Error,
    'warmupDriftPct',
  );

  // Identical appImage and pgImage digests fail closed.
  const dupImages = buildCandidate({
    workloadHash,
    datasetHash,
    cacheMode: 'cold',
    appImage: APP_IMG,
    pgImage: APP_IMG,
  });
  assertThrows(
    () => validateCandidateManifest(dupImages.manifest, dupImages.rawRunsByHash),
    Error,
    'distinct',
  );

  // Non-zero crossTenantReads fails closed.
  const leakTenant = buildCandidate({
    workloadHash,
    datasetHash,
    cacheMode: 'warm',
    crossTenantReads: 1,
  });
  assertThrows(
    () => validateCandidateManifest(leakTenant.manifest, leakTenant.rawRunsByHash),
    Error,
    'crossTenantReads',
  );

  // Non-zero otelAttributeViolations fails closed.
  const leakOtel = buildCandidate({
    workloadHash,
    datasetHash,
    cacheMode: 'warm',
    otelAttributeViolations: 1,
  });
  assertThrows(
    () => validateCandidateManifest(leakOtel.manifest, leakOtel.rawRunsByHash),
    Error,
    'otelAttributeViolations',
  );
});

Deno.test('compareAgainstW0Baseline passes matched cold/warm candidates and never leaks baseline figures or ratios', async () => {
  for (const cacheMode of ['cold', 'warm'] as const) {
    const synth = await createSyntheticW0Store(cacheMode);
    try {
      const candidate = buildCandidate({
        workloadHash: synth.workloadHash,
        datasetHash: synth.datasetHash,
        cacheMode,
      });
      const result = compareAgainstW0Baseline({
        baselineStoreDir: synth.storeDir,
        baselineManifestHash: synth.manifestHash,
        candidateManifest: candidate.manifest,
        candidateRawRunsByHash: candidate.rawRunsByHash,
      });
      assertEquals(result.verdict, 'PASS');
      assertEquals(result.compared, true);
      assertEquals(result.cacheMode, cacheMode);
      assertEquals(result.failedControls, []);
      assertEquals(result.failedThresholds, []);
      assertConfidentialOutput(result);
    } finally {
      await Deno.remove(synth.storeDir, { recursive: true });
    }
  }
});

Deno.test('compareAgainstW0Baseline fails closed on every mismatched control (workload, dataset, clients, durationSeconds, maxWarmupDriftPct, policy.cache)', async () => {
  const synth = await createSyntheticW0Store('warm');
  try {
    const cases: Array<
      { label: string; override: Parameters<typeof buildCandidate>[0]; expectControl: string }
    > = [
      {
        label: 'workload',
        override: {
          workloadHash: sha256Text('other-workload'),
          datasetHash: synth.datasetHash,
          cacheMode: 'warm',
        },
        expectControl: 'workload',
      },
      {
        label: 'dataset',
        override: {
          workloadHash: synth.workloadHash,
          datasetHash: sha256Text('other-dataset'),
          cacheMode: 'warm',
        },
        expectControl: 'dataset',
      },
      {
        label: 'clients',
        override: {
          workloadHash: synth.workloadHash,
          datasetHash: synth.datasetHash,
          cacheMode: 'warm',
          clients: 16,
        },
        expectControl: 'clients',
      },
      {
        label: 'durationSeconds',
        override: {
          workloadHash: synth.workloadHash,
          datasetHash: synth.datasetHash,
          cacheMode: 'warm',
          durationSeconds: 10,
        },
        expectControl: 'durationSeconds',
      },
      {
        label: 'maxWarmupDriftPct',
        override: {
          workloadHash: synth.workloadHash,
          datasetHash: synth.datasetHash,
          cacheMode: 'warm',
          maxWarmupDriftPct: 15,
        },
        expectControl: 'maxWarmupDriftPct',
      },
      {
        label: 'policy.cache',
        override: {
          workloadHash: synth.workloadHash,
          datasetHash: synth.datasetHash,
          cacheMode: 'cold',
        },
        expectControl: 'policy',
      },
    ];

    for (const c of cases) {
      const candidate = buildCandidate(c.override);
      const result = compareAgainstW0Baseline({
        baselineStoreDir: synth.storeDir,
        baselineManifestHash: synth.manifestHash,
        candidateManifest: candidate.manifest,
        candidateRawRunsByHash: candidate.rawRunsByHash,
      });
      assertEquals(result.verdict, 'FAIL', `${c.label} mismatch must FAIL`);
      assert(
        result.failedControls.includes(c.expectControl),
        `${c.label} expected failedControls to include ${c.expectControl}, got ${
          JSON.stringify(result.failedControls)
        }`,
      );
      assertConfidentialOutput(result);
    }
  } finally {
    await Deno.remove(synth.storeDir, { recursive: true });
  }
});

Deno.test('compareAgainstW0Baseline fails closed on ceiling, steadyP99Ms (>1.25x), and peakRssBytes regressions with zero baseline leaks', async () => {
  const synth = await createSyntheticW0Store('cold');
  try {
    // 1. Ceiling regression
    const lowCeiling = buildCandidate({
      workloadHash: synth.workloadHash,
      datasetHash: synth.datasetHash,
      cacheMode: 'cold',
      ceiling: SENTINEL_CEILING - 1,
    });
    const r1 = compareAgainstW0Baseline({
      baselineStoreDir: synth.storeDir,
      baselineManifestHash: synth.manifestHash,
      candidateManifest: lowCeiling.manifest,
      candidateRawRunsByHash: lowCeiling.rawRunsByHash,
    });
    assertEquals(r1.verdict, 'FAIL');
    assertEquals(r1.failedThresholds, ['ceiling']);
    assertConfidentialOutput(r1);

    // 2. Steady P99 latency regression (> 1.25x)
    const highP99 = buildCandidate({
      workloadHash: synth.workloadHash,
      datasetHash: synth.datasetHash,
      cacheMode: 'cold',
      steadyP99Ms: SENTINEL_P99_MS * 1.26,
    });
    const r2 = compareAgainstW0Baseline({
      baselineStoreDir: synth.storeDir,
      baselineManifestHash: synth.manifestHash,
      candidateManifest: highP99.manifest,
      candidateRawRunsByHash: highP99.rawRunsByHash,
    });
    assertEquals(r2.verdict, 'FAIL');
    assertEquals(r2.failedThresholds, ['steadyP99Ms']);
    assertConfidentialOutput(r2);

    // 3. Peak RSS memory regression
    const highRss = buildCandidate({
      workloadHash: synth.workloadHash,
      datasetHash: synth.datasetHash,
      cacheMode: 'cold',
      peakRssBytes: SENTINEL_RSS_BYTES + 1,
    });
    const r3 = compareAgainstW0Baseline({
      baselineStoreDir: synth.storeDir,
      baselineManifestHash: synth.manifestHash,
      candidateManifest: highRss.manifest,
      candidateRawRunsByHash: highRss.rawRunsByHash,
    });
    assertEquals(r3.verdict, 'FAIL');
    assertEquals(r3.failedThresholds, ['peakRssBytes']);
    assertConfidentialOutput(r3);
  } finally {
    await Deno.remove(synth.storeDir, { recursive: true });
  }
});

Deno.test('compareAgainstW0Baseline refuses pre-GA candidates and resolveComparisonStatuses keeps uncompared modes unmatched', async () => {
  const synth = await createSyntheticW0Store('warm');
  try {
    const preGa = buildCandidate({
      workloadHash: synth.workloadHash,
      datasetHash: synth.datasetHash,
      cacheMode: 'warm',
      drizzleGaReady: false,
    });
    const verdict = compareAgainstW0Baseline({
      baselineStoreDir: synth.storeDir,
      baselineManifestHash: synth.manifestHash,
      candidateManifest: preGa.manifest,
      candidateRawRunsByHash: preGa.rawRunsByHash,
    });
    assertEquals(verdict.verdict, 'FAIL');
    assertEquals(verdict.failedControls, ['drizzleGaReady']);
    assertConfidentialOutput(verdict);
  } finally {
    await Deno.remove(synth.storeDir, { recursive: true });
  }

  const passWarm = {
    verdict: 'PASS' as const,
    compared: true as const,
    cacheMode: 'warm' as const,
    checkedControls: [],
    failedControls: [],
    failedThresholds: [],
  };
  const passCold = { ...passWarm, cacheMode: 'cold' as const };
  const failCold = { ...passCold, verdict: 'FAIL' as const };

  // Comparing only warm MUST leave cold and overall unmatched (never promote cold).
  assertEquals(resolveComparisonStatuses({ warmVerdict: passWarm }), {
    overall: CANDIDATE_UNMATCHED_STATUS,
    cold: CANDIDATE_UNMATCHED_STATUS,
    warm: CANDIDATE_COMPARED_PASS_STATUS,
  });
  // Both passing -> compared-pass.
  assertEquals(resolveComparisonStatuses({ coldVerdict: passCold, warmVerdict: passWarm }), {
    overall: CANDIDATE_COMPARED_PASS_STATUS,
    cold: CANDIDATE_COMPARED_PASS_STATUS,
    warm: CANDIDATE_COMPARED_PASS_STATUS,
  });
  // Any failing -> compared-fail overall, per-mode preserved.
  assertEquals(resolveComparisonStatuses({ coldVerdict: failCold, warmVerdict: passWarm }), {
    overall: CANDIDATE_COMPARED_FAIL_STATUS,
    cold: CANDIDATE_COMPARED_FAIL_STATUS,
    warm: CANDIDATE_COMPARED_PASS_STATUS,
  });
});

Deno.test('committed guarded-runtime-receipt.json and raw run files match current fixtures and pass manifest validation', async () => {
  const runDir = resolve(dirname(new URL(import.meta.url).pathname));
  const receipt = JSON.parse(
    await Deno.readTextFile(join(runDir, 'guarded-runtime-receipt.json')),
  ) as GuardedRuntimeReceipt;
  const expectedWorkloadHash = sha256Bytes(
    await Deno.readFile(join(runDir, 'fixtures', 'guarded-workload.ts')),
  );
  const expectedDatasetHash = sha256Bytes(
    await Deno.readFile(join(runDir, 'fixtures', 'dataset-seed.sql')),
  );

  const rawRunsByHash: Record<string, GuardedRunRecord> = {};
  for (const mode of ['cold', 'warm'] as const) {
    const manifest = receipt.manifests[mode];
    assertEquals(manifest.workload, expectedWorkloadHash);
    assertEquals(manifest.dataset, expectedDatasetHash);
    assertEquals(manifest.runs.length, 5);
    for (const hash of manifest.runs) {
      const rawText = await Deno.readTextFile(join(runDir, 'raw', `${hash}.json`));
      assertEquals(sha256Text(rawText), hash);
      rawRunsByHash[hash] = JSON.parse(rawText) as GuardedRunRecord;
    }
    const validated = validateCandidateManifest(manifest, rawRunsByHash);
    assertEquals(validated.length, 5);
  }

  assertEquals(receipt.cdcConformance.ok, true);
  assertEquals(receipt.cdcConformance.earlyWalAcknowledgements, 0);
  assertEquals(receipt.cdcConformance.lostCommittedEvents, 0);
  assertEquals(receipt.cdcConformance.duplicateDurableSideEffects, 0);
  assertEquals(receipt.cdcConformance.crossTenantReads, 0);
  assertEquals(receipt.cdcConformance.stalePostInvalidationReads, 0);
  assertEquals(receipt.cdcConformance.proxyAuthorizedTenantA, true);
  assertEquals(receipt.cdcConformance.proxyRejectedRevokedOrForeign, true);
  assertEquals(receipt.status, CANDIDATE_UNMATCHED_STATUS);
});
