import { assertEquals, assertRejects } from '@std/assert';
import {
  buildReleaseReceiptPath,
  serializeReleaseReceipt,
  verifyWorkspaceJsrProvenance,
} from './verify-jsr-provenance.ts';

const VALID_SHA = 'a'.repeat(40);
const WRONG_SHA = 'b'.repeat(40);
const VALID_CHECKSUM = `sha256-${'c'.repeat(64)}`;

function mockFetcher(
  overrides: Partial<{
    metaStatus: number;
    manifest: Record<string, { size: number; checksum: string }>;
    apiStatus: number;
    yanked: boolean;
    rekorLogId: string | null;
    hasProvenance: boolean;
    attestedCommitSha: string;
    attestedRunId: string;
    attestedRepository: string;
  }> = {},
): typeof fetch {
  return (input) => {
    const url = String(input);
    if (url.endsWith('_meta.json')) {
      if ((overrides.metaStatus ?? 200) !== 200) {
        return Promise.resolve(new Response('not found', { status: overrides.metaStatus }));
      }
      return Promise.resolve(
        Response.json({
          manifest: overrides.manifest ?? {
            '/deno.json': { size: 120, checksum: VALID_CHECKSUM },
            '/mod.ts': { size: 64, checksum: VALID_CHECKSUM },
          },
        }),
      );
    }
    if ((overrides.apiStatus ?? 200) !== 200) {
      return Promise.resolve(new Response('error', { status: overrides.apiStatus }));
    }
    return Promise.resolve(
      Response.json({
        version: '0.1.0-alpha.1',
        yanked: overrides.yanked ?? false,
        rekorLogId: overrides.rekorLogId !== undefined ? overrides.rekorLogId : 'rekor-log-123',
        meta: { hasProvenance: overrides.hasProvenance ?? true },
        provenance: {
          commitSha: overrides.attestedCommitSha ?? VALID_SHA,
          githubActionsRunId: overrides.attestedRunId ?? '50100000001',
          repository: overrides.attestedRepository ?? 'rickylabs/netscript',
        },
      }),
    );
  };
}

Deno.test('verifyWorkspaceJsrProvenance passes when every member has valid checksums and matching OIDC provenance', async () => {
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/mcp', '@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher(),
  });
  assertEquals(report.passed, true);
  assertEquals(report.verifiedCount, 2);
  assertEquals(report.failedCount, 0);
  assertEquals(report.members[0]?.manifestFileCount, 2);
  assertEquals(report.members[0]?.rekorLogId, 'rekor-log-123');
});

Deno.test('verifyWorkspaceJsrProvenance fails closed on mismatched commit SHA, missing provenance, yanked version, or bad checksum', async () => {
  const badCommit = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher({ attestedCommitSha: WRONG_SHA }),
  });
  assertEquals(badCommit.passed, false);
  assertEquals(badCommit.members[0]?.provenanceOk, false);

  const missingProv = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher({ rekorLogId: null, hasProvenance: false }),
  });
  assertEquals(missingProv.passed, false);

  const yanked = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher({ yanked: true }),
  });
  assertEquals(yanked.passed, false);

  const badChecksum = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher({ manifest: { '/mod.ts': { size: 10, checksum: 'not-a-sha256' } } }),
  });
  assertEquals(badChecksum.passed, false);
  assertEquals(badChecksum.members[0]?.integrityOk, false);

  await assertRejects(
    () =>
      verifyWorkspaceJsrProvenance({
        packageNames: ['@netscript/cli'],
        version: '0.1.0-alpha.1',
        expectedCommitSha: 'short',
        expectedRunId: '1',
        expectedRepository: 'rickylabs/netscript',
        fetcher: mockFetcher(),
      }),
    Error,
    'expectedCommitSha must be a full Git SHA',
  );
});

Deno.test('release receipt path and serializer enforce preview tag and digest invariants', async () => {
  const report = await verifyWorkspaceJsrProvenance({
    packageNames: ['@netscript/cli'],
    version: '0.1.0-alpha.1',
    expectedCommitSha: VALID_SHA,
    expectedRunId: '50100000001',
    expectedRepository: 'rickylabs/netscript',
    fetcher: mockFetcher(),
  });
  const path = buildReleaseReceiptPath('preview-0.1.0-alpha.1', WRONG_SHA, '50100000001', '1');
  assertEquals(
    path,
    `receipts/preview-0.1.0-alpha.1/${'b'.repeat(12)}-run-50100000001-attempt-1.json`,
  );

  const serialized = serializeReleaseReceipt({
    schemaVersion: 1,
    tag: 'preview-0.1.0-alpha.1',
    tagObjectSha: WRONG_SHA,
    manifestSha256: 'd'.repeat(64),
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
  assertEquals(JSON.parse(serialized).version, '0.1.0-alpha.1');
});
