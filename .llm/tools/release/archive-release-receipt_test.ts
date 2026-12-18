import { assertEquals, assertRejects } from '@std/assert';
import { archiveReleaseReceipt } from './archive-release-receipt.ts';
import { runCommand } from './prepare-release.ts';
import type { ReleaseReceiptRecord } from './verify-jsr-provenance.ts';

function makeReceipt(overrides: Partial<ReleaseReceiptRecord> = {}): ReleaseReceiptRecord {
  return {
    schemaVersion: 1,
    tag: 'preview-0.1.0-alpha.1',
    tagObjectSha: 'c'.repeat(40),
    manifestSha256: 'd'.repeat(64),
    version: '0.1.0-alpha.1',
    commitSha: 'a'.repeat(40),
    runId: '50100000001',
    runAttempt: '1',
    uploaded: ['@netscript/mcp', '@netscript/cli'],
    missing: [],
    provenance: {
      schemaVersion: 1,
      version: '0.1.0-alpha.1',
      expectedCommitSha: 'a'.repeat(40),
      expectedRunId: '50100000001',
      expectedRepository: 'rickylabs/netscript',
      passed: true,
      verifiedCount: 2,
      failedCount: 0,
      members: [],
    },
    e2eVerdict: 'passed',
    e2eRunId: '50100000002',
    recordedAt: '2026-12-18T02:00:00.000Z',
    ...overrides,
  };
}

Deno.test('archiveReleaseReceipt initializes orphan release-receipts branch, appends runs, and refuses overwrites', async () => {
  const bareRemote = await Deno.makeTempDir({ prefix: 'netscript-receipts-remote-' });
  try {
    const initRes = await runCommand('git', ['init', '--bare', '-b', 'main'], bareRemote);
    assertEquals(initRes.code, 0, initRes.stderr);

    // First receipt creates orphan refs/heads/release-receipts.
    const first = await archiveReleaseReceipt({
      remoteUrl: bareRemote,
      receipt: makeReceipt({ runAttempt: '1', e2eVerdict: 'failed' }),
    });
    assertEquals(first.pushed, true);
    assertEquals(
      first.receiptPath,
      `receipts/preview-0.1.0-alpha.1/${'c'.repeat(12)}-${
        'd'.repeat(12)
      }-run-50100000001-attempt-1.json`,
    );

    // Second receipt (new attempt) appends cleanly onto the same orphan branch.
    const second = await archiveReleaseReceipt({
      remoteUrl: bareRemote,
      receipt: makeReceipt({ runAttempt: '2', e2eVerdict: 'passed' }),
    });
    assertEquals(second.pushed, true);
    assert(second.commitSha !== first.commitSha);

    // Both receipts exist on refs/heads/release-receipts and preserve the failed attempt.
    const treeList = await runCommand(
      'git',
      ['ls-tree', '-r', '--name-only', 'refs/heads/release-receipts'],
      bareRemote,
    );
    assertEquals(treeList.code, 0, treeList.stderr);
    const archivedFiles = treeList.stdout.trim().split(/\r?\n/).sort();
    assertEquals(archivedFiles, [first.receiptPath, second.receiptPath].sort());

    // Attempting to overwrite an existing receipt path fails closed (append-only).
    await assertRejects(
      () =>
        archiveReleaseReceipt({
          remoteUrl: bareRemote,
          receipt: makeReceipt({ runAttempt: '1', e2eVerdict: 'passed' }),
        }),
      Error,
      'refusing overwrite',
    );

    // Unreachable/invalid remote fails closed on ls-remote instead of initializing a fresh orphan commit (F6).
    await assertRejects(
      () =>
        archiveReleaseReceipt({
          remoteUrl: `${bareRemote}-nonexistent-remote-path`,
          receipt: makeReceipt({ runAttempt: '3', e2eVerdict: 'passed' }),
          maxPushAttempts: 1,
        }),
      Error,
      'Failed to probe remote branch refs/heads/release-receipts',
    );
  } finally {
    await Deno.remove(bareRemote, { recursive: true });
  }
});

function assert(cond: unknown): asserts cond {
  if (!cond) throw new Error('Assertion failed');
}
