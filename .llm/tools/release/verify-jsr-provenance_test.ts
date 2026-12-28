import { assertEquals, assertRejects } from '@std/assert';
import {
  buildReleaseReceiptPath,
  serializeReleaseReceipt,
  verifyWorkspaceJsrProvenance,
} from './verify-jsr-provenance.ts';

const VALID_SHA = 'a'.repeat(40);
const WRONG_SHA = 'b'.repeat(40);
const MANIFEST_SHA = 'd'.repeat(64);

async function sha256(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function createMockRegistryFetcher(
  overrides: Partial<{
    packageName: string;
    version: string;
    tamperedFileBody: string;
    yanked: boolean;
    rekorLogId: string | null;
    rekorStatus: number;
    omitAttestation: boolean;
    attestedSubjectSha256: string;
    attestedCommitSha: string | null;
    attestedRunId: string | null;
    attestedRepository: string | null;
    attestedWorkflowRef: string;
    attestedWorkflowPath: string;
  }> = {},
): Promise<typeof fetch> {
  const pkg = overrides.packageName ?? '@netscript/cli';
  const version = overrides.version ?? '0.1.0-alpha.1';
  const modBody = 'export const cli = true;\n';
  const denoBody = JSON.stringify({ name: pkg, version, exports: './mod.ts' });
  const modSha = await sha256(modBody);
  const denoSha = await sha256(denoBody);
  const metaJson = JSON.stringify({
    manifest: {
      '/deno.json': {
        size: new TextEncoder().encode(denoBody).byteLength,
        checksum: `sha256-${denoSha}`,
      },
      '/mod.ts': {
        size: new TextEncoder().encode(modBody).byteLength,
        checksum: `sha256-${modSha}`,
      },
    },
  });
  const rawMetaSha = await sha256(metaJson);

  return (input) => {
    const url = String(input);
    if (url.endsWith('_meta.json')) {
      return Promise.resolve(new Response(metaJson, { status: 200 }));
    }
    if (url.endsWith('/mod.ts')) {
      return Promise.resolve(new Response(overrides.tamperedFileBody ?? modBody, { status: 200 }));
    }
    if (url.endsWith('/deno.json')) {
      return Promise.resolve(new Response(denoBody, { status: 200 }));
    }
    if (url.includes('api.jsr.io/scopes/')) {
      return Promise.resolve(
        Response.json({
          version,
          yanked: overrides.yanked ?? false,
          rekorLogId: overrides.rekorLogId !== undefined ? overrides.rekorLogId : '4288441952',
        }),
      );
    }
    if (url.includes('rekor.sigstore.dev/api/v1/log/entries')) {
      if ((overrides.rekorStatus ?? 200) !== 200) {
        return Promise.resolve(new Response('not found', { status: overrides.rekorStatus }));
      }
      if (overrides.omitAttestation) {
        return Promise.resolve(Response.json({ uuid1: { logIndex: 4288441952 } }));
      }
      const statement = {
        type: 'https://in-toto.io/Statement/v1',
        subject: [
          {
            name: `pkg:jsr/${pkg}@${version}`,
            digest: { sha256: overrides.attestedSubjectSha256 ?? rawMetaSha },
          },
        ],
        predicateType: 'https://slsa.dev/provenance/v1',
        predicate: {
          buildDefinition: {
            resolvedDependencies: overrides.attestedCommitSha === null ? [] : [
              {
                uri: `git+https://github.com/rickylabs/netscript@refs/tags/preview-${version}`,
                digest: { gitCommit: overrides.attestedCommitSha ?? VALID_SHA },
              },
            ],
            externalParameters: {
              workflow: {
                ref: overrides.attestedWorkflowRef ?? `refs/tags/preview-${version}`,
                repository: overrides.attestedRepository === null
                  ? undefined
                  : (overrides.attestedRepository ?? 'https://github.com/rickylabs/netscript'),
                path: overrides.attestedWorkflowPath ??
                  '.github/workflows/release-preview-publish.yml',
              },
            },
          },
          runDetails: {
            metadata: {
              invocationId: overrides.attestedRunId === null
                ? ''
                : `https://github.com/rickylabs/netscript/actions/runs/${
                  overrides.attestedRunId ?? '50100000001'
                }/attempts/1`,
            },
          },
        },
      };
      return Promise.resolve(
        Response.json({
          uuid1: {
            logIndex: 4288441952,
            attestation: { data: btoa(JSON.stringify(statement)) },
          },
        }),
      );
    }
    return Promise.resolve(new Response('not found', { status: 404 }));
  };
}

Deno.test('verifyWorkspaceJsrProvenance verifies downloaded file bytes, _meta.json SHA-256, and Sigstore Rekor SLSA provenance end-to-end', async () => {
  const fetcher = await createMockRegistryFetcher({ packageName: '@netscript/cli' });
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    expectedTag: 'preview-0.1.0-alpha.1',
    expectedWorkflowPath: '.github/workflows/release-preview-publish.yml',
    fetcher,
  });
  assertEquals(report.passed, true);
  assertEquals(report.verifiedCount, 1);
  assertEquals(report.failedCount, 0);
  assertEquals(report.members[0]?.verifiedFileCount, 2);
  assertEquals(report.members[0]?.attestedCommitSha, VALID_SHA);
  assertEquals(report.members[0]?.attestedRunId, '50100000001');
});

Deno.test('verifyWorkspaceJsrProvenance fails closed on tampered file bytes, missing Rekor attestation, absent claims, wrong commit/run/tag/repo, or yanked version', async () => {
  const cases: Array<[string, Parameters<typeof createMockRegistryFetcher>[0]]> = [
    ['tampered file bytes', { tamperedFileBody: 'export const cli = false;\n' }],
    ['missing rekorLogId', { rekorLogId: null }],
    ['rekor entry 404', { rekorStatus: 404 }],
    ['missing attestation in rekor entry', { omitAttestation: true }],
    ['mismatched subject digest', { attestedSubjectSha256: 'f'.repeat(64) }],
    ['absent gitCommit claim', { attestedCommitSha: null }],
    ['mismatched gitCommit', { attestedCommitSha: WRONG_SHA }],
    ['absent runId claim', { attestedRunId: null }],
    ['mismatched runId', { attestedRunId: '99999999999' }],
    ['absent repository claim', { attestedRepository: null }],
    ['mismatched repository', { attestedRepository: 'https://github.com/evil/netscript' }],
    ['mismatched tag ref', { attestedWorkflowRef: 'refs/heads/feat/rogue' }],
    ['mismatched workflow path', { attestedWorkflowPath: '.github/workflows/publish.yml' }],
    ['yanked version', { yanked: true }],
  ];

  for (const [label, override] of cases) {
    const fetcher = await createMockRegistryFetcher(override);
    const report = await verifyWorkspaceJsrProvenance({
      packageNames: ['@netscript/cli'],
      version: '0.1.0-alpha.1',
      expectedCommitSha: VALID_SHA,
      expectedRunId: '50100000001',
      expectedRepository: 'rickylabs/netscript',
      expectedTag: 'preview-0.1.0-alpha.1',
      expectedWorkflowPath: '.github/workflows/release-preview-publish.yml',
      fetcher,
    });
    assertEquals(report.passed, false, `Expected fail-closed for case: ${label}`);
    assertEquals(report.failedCount, 1, `Expected failedCount=1 for case: ${label}`);
  }

  await assertRejects(
    async () =>
      await verifyWorkspaceJsrProvenance({
        packageNames: ['@netscript/cli'],
        version: '0.1.0-alpha.1',
        expectedCommitSha: 'short',
        expectedRunId: '1',
        expectedRepository: 'rickylabs/netscript',
        fetcher: await createMockRegistryFetcher(),
      }),
    Error,
    'expectedCommitSha must be a full Git SHA',
  );
});

Deno.test('release receipt path keys by tag object SHA, manifest SHA-256, run ID, and attempt', async () => {
  const fetcher = await createMockRegistryFetcher();
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher,
  });
  const path = buildReleaseReceiptPath(
    'preview-0.1.0-alpha.1',
    WRONG_SHA,
    MANIFEST_SHA,
    '50100000001',
    '1',
  );
  assertEquals(
    path,
    `receipts/preview-0.1.0-alpha.1/${'b'.repeat(12)}-${
      'd'.repeat(12)
    }-run-50100000001-attempt-1.json`,
  );

  const serialized = serializeReleaseReceipt({
    schemaVersion: 1,
    tag: 'preview-0.1.0-alpha.1',
    tagObjectSha: WRONG_SHA,
    manifestSha256: MANIFEST_SHA,
    version: '0.1.0-alpha.1',
    commitSha: VALID_SHA,
    runId: '50100000001',
    runAttempt: '1',
    uploaded: ['@netscript/cli'],
    missing: [],
    provenance: report,
    e2eVerdict: 'passed',
    e2eRunId: '50100000002',
    recordedAt: '2026-12-17T22:00:00Z',
  });
  assertEquals(JSON.parse(serialized).manifestSha256, MANIFEST_SHA);

  // M4: serializeReleaseReceipt rejects invalid runId, runAttempt, recordedAt, overlapping uploaded/missing, and empty coverage.
  const baseReceipt = JSON.parse(serialized);
  for (
    const [label, patch, expectedErr] of [
      ['non-numeric runId', { runId: 'abc' }, 'Invalid receipt runId'],
      ['zero runAttempt', { runAttempt: '0' }, 'Invalid receipt runAttempt'],
      ['invalid recordedAt', { recordedAt: 'not-a-date' }, 'Invalid receipt recordedAt'],
      [
        'overlapping uploaded and missing',
        { missing: ['@netscript/cli'] },
        'both uploaded and missing',
      ],
      [
        'empty uploaded and missing',
        { uploaded: [], missing: [] },
        'at least one uploaded or missing',
      ],
    ] as const
  ) {
    await assertRejects(
      () => Promise.resolve().then(() => serializeReleaseReceipt({ ...baseReceipt, ...patch })),
      Error,
      expectedErr,
      `Expected failure for ${label}`,
    );
  }
});

Deno.test('verifyWorkspaceJsrProvenance retries bounded transient 404/503 responses before succeeding', async () => {
  const baseFetcher = await createMockRegistryFetcher({ packageName: '@netscript/cli' });
  let metaCalls = 0;
  const flakyFetcher: typeof fetch = (input, init) => {
    if (String(input).endsWith('_meta.json') && metaCalls++ < 1) {
      return Promise.resolve(new Response('propagating', { status: 404 }));
    }
    return baseFetcher(input, init);
  };
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    expectedTag: 'preview-0.1.0-alpha.1',
    expectedWorkflowPath: '.github/workflows/release-preview-publish.yml',
    fetcher: flakyFetcher,
    maxRetries: 2,
    retryBaseDelayMs: 1,
  });
  assertEquals(report.passed, true);
  assertEquals(metaCalls, 2);
});

Deno.test('verifyWorkspaceJsrProvenance bounds concurrency and preserves deterministic member order', async () => {
  const packageNames = [
    '@netscript/pkg-0',
    '@netscript/pkg-1',
    '@netscript/pkg-2',
    '@netscript/pkg-3',
    '@netscript/pkg-4',
    '@netscript/pkg-5',
    '@netscript/pkg-6',
    '@netscript/pkg-7',
  ];
  const fetchers = new Map<string, typeof fetch>();
  const logIdToPkg = new Map<string, string>();
  for (const [idx, name] of packageNames.entries()) {
    const logId = String(4288441000 + idx);
    logIdToPkg.set(logId, name);
    fetchers.set(name, await createMockRegistryFetcher({ packageName: name, rekorLogId: logId }));
  }

  let activeMembers = 0;
  let maxActiveMembers = 0;

  const concurrentFetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const rekorMatch = /logIndex=(\d+)/.exec(url);
    const pkg = rekorMatch ? logIdToPkg.get(rekorMatch[1]) : packageNames.find((name) => {
      const bare = name.slice('@netscript/'.length);
      return url.includes(`${name}/`) || url.includes(`/packages/${bare}/`);
    });
    if (!pkg) return new Response('not found', { status: 404 });

    const isStart = url.endsWith('_meta.json');
    const isEnd = Boolean(rekorMatch);
    if (isStart) {
      activeMembers++;
      maxActiveMembers = Math.max(maxActiveMembers, activeMembers);
      // Reverse delay so later packages finish faster than earlier ones, testing order preservation.
      const idx = packageNames.indexOf(pkg);
      await new Promise((resolve) => setTimeout(resolve, (packageNames.length - idx) * 2));
    }
    try {
      return await fetchers.get(pkg)!(input, init);
    } finally {
      if (isEnd) {
        activeMembers--;
      }
    }
  };

  const report = await verifyWorkspaceJsrProvenance({
    packageNames,
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    expectedTag: 'preview-0.1.0-alpha.1',
    expectedWorkflowPath: '.github/workflows/release-preview-publish.yml',
    fetcher: concurrentFetcher,
    concurrency: 3,
  });

  assertEquals(report.passed, true);
  assertEquals(report.verifiedCount, packageNames.length);
  assertEquals(
    report.members.map((m) => m.packageName),
    packageNames,
  );
  assertEquals(
    maxActiveMembers <= 3,
    true,
    `expected max concurrency <= 3, saw ${maxActiveMembers}`,
  );
  assertEquals(maxActiveMembers >= 2, true, `expected parallel workers, saw ${maxActiveMembers}`);
});
