import { dirname, join } from 'jsr:@std/path@^1.0.0';
import { type ReleaseCommandRunner, runCommand } from './command-runner.ts';
import {
  buildReleaseReceiptPath,
  type ProvenanceVerificationReport,
  type ReleaseReceiptRecord,
  serializeReleaseReceipt,
} from './verify-jsr-provenance.ts';

export const RELEASE_RECEIPTS_BRANCH = 'release-receipts';

export interface ArchiveReleaseReceiptOptions {
  readonly remoteUrl: string;
  readonly receipt: ReleaseReceiptRecord;
  readonly branch?: string;
  readonly dryRun?: boolean;
  readonly maxPushAttempts?: number;
  readonly gitAuthorName?: string;
  readonly gitAuthorEmail?: string;
}

export interface ArchiveReleaseReceiptResult {
  readonly branch: string;
  readonly receiptPath: string;
  readonly commitSha?: string;
  readonly pushed: boolean;
}

/**
 * Append an immutable JSON release receipt onto the dedicated orphan branch
 * `refs/heads/release-receipts` (keyed by tag object SHA, manifest SHA-256,
 * run ID, and run attempt). Refuses to overwrite an existing receipt path
 * and retries boundedly on non-fast-forward concurrent pushes.
 */
export async function archiveReleaseReceipt(
  options: ArchiveReleaseReceiptOptions,
  runner: ReleaseCommandRunner = runCommand,
): Promise<ArchiveReleaseReceiptResult> {
  const branch = options.branch ?? RELEASE_RECEIPTS_BRANCH;
  const maxAttempts = options.maxPushAttempts ?? 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error(`maxPushAttempts must be a positive integer, got ${maxAttempts}`);
  }

  const receiptJson = serializeReleaseReceipt(options.receipt);
  const receiptPath = buildReleaseReceiptPath(
    options.receipt.tag,
    options.receipt.tagObjectSha,
    options.receipt.manifestSha256,
    options.receipt.runId,
    options.receipt.runAttempt,
  );

  if (options.dryRun) {
    return { branch, receiptPath, pushed: false };
  }

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const tmpDir = await Deno.makeTempDir({ prefix: 'netscript-release-receipts-' });
    try {
      await mustGit(tmpDir, ['init', '-b', branch], runner);
      await mustGit(
        tmpDir,
        ['config', 'user.name', options.gitAuthorName ?? 'github-actions[bot]'],
        runner,
      );
      await mustGit(
        tmpDir,
        [
          'config',
          'user.email',
          options.gitAuthorEmail ?? '41898282+github-actions[bot]@users.noreply.github.com',
        ],
        runner,
      );
      await mustGit(tmpDir, ['remote', 'add', 'origin', options.remoteUrl], runner);

      const authArgs = buildGitAuthArgs(options.remoteUrl);
      const lsRemote = await runner(
        'git',
        [...authArgs, 'ls-remote', '--heads', 'origin', `refs/heads/${branch}`],
        tmpDir,
      );
      if (lsRemote.code !== 0) {
        throw new Error(
          `Failed to probe remote branch refs/heads/${branch} (exit ${lsRemote.code}): ${lsRemote.stderr.trim()}`,
        );
      }
      const remoteBranchExists = lsRemote.stdout.trim().length > 0;
      if (remoteBranchExists) {
        const fetchRes = await runner(
          'git',
          [...authArgs, 'fetch', '--depth=1', 'origin', `refs/heads/${branch}`],
          tmpDir,
        );
        if (fetchRes.code !== 0) {
          throw new Error(
            `git fetch origin refs/heads/${branch} failed (exit ${fetchRes.code}): ${fetchRes.stderr.trim()}`,
          );
        }
        await mustGit(tmpDir, ['checkout', '-B', branch, 'FETCH_HEAD'], runner);
      } else {
        // Initialize the append-only orphan branch only when remote definitively reports branch absent.
        await mustGit(tmpDir, ['checkout', '--orphan', branch], runner);
      }

      const fullReceiptPath = join(tmpDir, receiptPath);
      try {
        await Deno.stat(fullReceiptPath);
        throw new Error(
          `Release receipt '${receiptPath}' already exists on ${branch}; refusing overwrite (append-only archive).`,
        );
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }

      await Deno.mkdir(dirname(fullReceiptPath), { recursive: true });
      await Deno.writeTextFile(fullReceiptPath, receiptJson);
      await mustGit(tmpDir, ['add', '--', receiptPath], runner);
      await mustGit(
        tmpDir,
        [
          'commit',
          '-m',
          `chore(receipts): record ${options.receipt.tag} run ${options.receipt.runId} attempt ${options.receipt.runAttempt}`,
        ],
        runner,
      );
      const commitSha = (await mustGit(tmpDir, ['rev-parse', 'HEAD'], runner)).trim();
      const pushRes = await runner(
        'git',
        [...authArgs, 'push', 'origin', `HEAD:refs/heads/${branch}`],
        tmpDir,
      );
      if (pushRes.code === 0) {
        return { branch, receiptPath, commitSha, pushed: true };
      }
      lastError = new Error(
        `git push origin HEAD:refs/heads/${branch} failed (attempt ${attempt}/${maxAttempts}, exit ${pushRes.code}): ${pushRes.stderr.trim()}`,
      );
    } finally {
      await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
    }
  }

  throw lastError ?? new Error(`Failed to push release receipt to ${branch}.`);
}

function buildGitAuthArgs(remoteUrl: string): string[] {
  if (!remoteUrl.startsWith('https://github.com/')) return [];
  const token = Deno.env.get('GH_TOKEN') ?? Deno.env.get('GITHUB_TOKEN');
  if (!token) return [];
  const encoded = btoa(`x-access-token:${token}`);
  return ['-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${encoded}`];
}

async function mustGit(
  cwd: string,
  args: readonly string[],
  runner: ReleaseCommandRunner,
): Promise<string> {
  const res = await runner('git', args, cwd);
  if (res.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (exit ${res.code}): ${res.stderr.trim()}`);
  }
  return res.stdout;
}

interface PublishOutcomeSummary {
  readonly published?: readonly string[];
  readonly missing?: readonly string[];
}

if (import.meta.main) {
  const args = Deno.args;
  const readFlag = (name: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const readFlags = (name: string): string[] => {
    const values: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === name && args[i + 1] !== undefined) {
        values.push(args[++i]);
      }
    }
    return values;
  };

  const tag = readFlag('--tag') ?? '';
  const tagObjectSha = readFlag('--tag-object-sha') ?? '';
  const manifestSha256 = readFlag('--manifest-sha') ?? '';
  const version = readFlag('--version') ?? '';
  const commitSha = readFlag('--commit-sha') ?? '';
  const runId = readFlag('--run-id') ?? '';
  const runAttempt = readFlag('--run-attempt') ?? '1';
  const repository = readFlag('--repo') ?? 'rickylabs/netscript';
  const e2eVerdictRaw = readFlag('--e2e-verdict') ?? 'pending';
  if (
    e2eVerdictRaw !== 'pending' &&
    e2eVerdictRaw !== 'passed' &&
    e2eVerdictRaw !== 'failed' &&
    e2eVerdictRaw !== 'skipped'
  ) {
    throw new Error(`Invalid --e2e-verdict: ${e2eVerdictRaw}`);
  }
  const e2eRunId = readFlag('--e2e-run-id') || undefined;
  const outcomeReportPath = readFlag('--outcome-report');
  const provenanceReportPath = readFlag('--provenance-report');
  const remoteUrl = readFlag('--remote') ??
    (await mustGit(Deno.cwd(), ['remote', 'get-url', 'origin'], runCommand)).trim();
  const branch = readFlag('--branch') ?? RELEASE_RECEIPTS_BRANCH;
  const dryRun = args.includes('--dry-run');
  const output = readFlag('--output');

  let uploaded: readonly string[] = [];
  let missing: readonly string[] = [];
  if (outcomeReportPath) {
    try {
      const outcome = JSON.parse(
        await Deno.readTextFile(outcomeReportPath),
      ) as PublishOutcomeSummary;
      uploaded = Array.isArray(outcome.published) ? outcome.published : [];
      missing = Array.isArray(outcome.missing) ? outcome.missing : [];
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }

  let provenance: ProvenanceVerificationReport | null = null;
  if (provenanceReportPath) {
    try {
      provenance = JSON.parse(
        await Deno.readTextFile(provenanceReportPath),
      ) as ProvenanceVerificationReport;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }

  if (!provenance) {
    const failedCount = Math.max(missing.length, uploaded.length + missing.length, 1);
    provenance = {
      schemaVersion: 1,
      version,
      expectedCommitSha: commitSha,
      expectedRunId: runId,
      expectedRepository: repository,
      expectedTag: tag,
      expectedWorkflowPath: '.github/workflows/release-preview-publish.yml',
      passed: false,
      verifiedCount: 0,
      failedCount,
      members: [],
    };
  }

  if (uploaded.length === 0 && missing.length === 0 && provenance.members.length > 0) {
    uploaded = provenance.members.map((m) => m.packageName);
  }

  const knownBlockers = readFlags('--known-blocker')
    .flatMap((v) => v.split(/[\r\n,]+/).map((s) => s.trim()))
    .filter(Boolean);

  const receipt: ReleaseReceiptRecord = {
    schemaVersion: 1,
    tag,
    tagObjectSha,
    manifestSha256,
    version,
    commitSha,
    runId,
    runAttempt,
    uploaded,
    missing,
    provenance,
    e2eVerdict: e2eVerdictRaw,
    ...(e2eRunId ? { e2eRunId } : {}),
    ...(knownBlockers.length > 0 ? { knownBlockers } : {}),
    recordedAt: new Date().toISOString(),
  };

  const result = await archiveReleaseReceipt({ remoteUrl, receipt, branch, dryRun });
  const serialized = `${JSON.stringify({ ...result, receipt }, null, 2)}\n`;
  if (output) {
    await Deno.mkdir(dirname(output), { recursive: true });
    await Deno.writeTextFile(output, serialized);
  }
  console.log(JSON.stringify(result));
}
