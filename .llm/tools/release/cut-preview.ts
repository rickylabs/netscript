import { dirname, join } from 'jsr:@std/path@^1.0.0';
import { type BumpResult, type VersionBumpMode } from '../deps/bump-version.ts';
import {
  mustRun,
  prepareRelease,
  type ReleaseCommandRunner,
  runCommand,
} from './prepare-release.ts';
import {
  buildPreviewTagManifest,
  findLatestPriorPreviewManifest,
  TRUSTED_PREVIEW_PATHS,
  verifyPreviewTagIdentity,
  verifyTrustedWorkflowParity,
} from './preview-manifest.ts';
import {
  formatPreviewTag,
  parsePreviewStage,
  type PreviewStage,
  validatePreviewStageVersion,
} from './preview-stage.ts';

export interface CutPreviewOptions {
  readonly root: string;
  readonly version: string;
  readonly stage: PreviewStage;
  readonly sourceCommitSha: string;
  readonly trustedWorkflowRevision: string;
  readonly denoVersion?: string;
  readonly sourceBranchRef?: string;
  readonly stableBaseSha?: string;
  readonly previousManifestSha256?: string;
  readonly includedPrs?: readonly string[];
  readonly excludedFeatures?: readonly string[];
  readonly reversions?: readonly string[];
  readonly migrationNotes?: readonly string[];
  readonly sourceTestEvidence?: readonly string[];
  readonly externalPreviewPins?: Readonly<Record<string, string>>;
  readonly dryRun?: boolean;
  readonly trustedPaths?: readonly string[];
}

export interface CutPreviewResult {
  readonly version: string;
  readonly tag: string;
  readonly sourceCommitSha: string;
  readonly releaseCommitSha: string;
  readonly releaseTreeSha: string;
  readonly tagObjectSha: string;
  readonly manifestSha256: string;
  readonly pushed: boolean;
}

export interface CutPreviewDependencies {
  readonly prepare: (
    root: string,
    version: string,
    label: string,
    mode: VersionBumpMode,
  ) => Promise<BumpResult>;
  readonly runner: ReleaseCommandRunner;
}

const defaultCutPreviewDependencies: CutPreviewDependencies = {
  prepare: prepareRelease,
  runner: runCommand,
};

/**
 * Prepare detached release commit R (with candidate S on `next` as sole parent),
 * build and attach the immutable RFC 0025 JSON manifest to annotated tag
 * `preview-<version>`, verify the tag fail-closed, and push ONLY `refs/tags/preview-<version>`.
 */
export async function cutPreviewRelease(
  options: CutPreviewOptions,
  dependencies: CutPreviewDependencies = defaultCutPreviewDependencies,
): Promise<CutPreviewResult> {
  const { root, version, stage, sourceCommitSha, trustedWorkflowRevision } = options;
  const runner = dependencies.runner;
  validatePreviewStageVersion(stage, version);
  const tag = formatPreviewTag(version);
  assertFullSha(sourceCommitSha, 'sourceCommitSha');
  assertFullSha(trustedWorkflowRevision, 'trustedWorkflowRevision');

  const status = await runner('git', ['status', '--porcelain'], root);
  if (status.code !== 0) {
    throw new Error(`git status --porcelain failed with exit ${status.code}.`);
  }
  if (status.stdout.trim() !== '') {
    throw new Error(
      'Preview release cut refused: working tree is dirty; R must be prepared from a clean checkout.',
    );
  }

  // Confirm sourceCommitSha S is reachable from the protected next ref.
  const sourceBranchRef = options.sourceBranchRef ?? 'refs/remotes/origin/next';
  const nextTipRes = await runner(
    'git',
    ['rev-parse', '--verify', '--quiet', sourceBranchRef],
    root,
  );
  if (nextTipRes.code !== 0) {
    throw new Error(
      `Preview release cut refused: required source branch ref '${sourceBranchRef}' is not present.`,
    );
  }
  const nextTip = nextTipRes.stdout.trim();
  const reachable = await runner(
    'git',
    ['merge-base', '--is-ancestor', sourceCommitSha, nextTip],
    root,
  );
  if (reachable.code !== 0) {
    throw new Error(
      `Preview release cut refused: candidate S (${sourceCommitSha}) is not reachable from ${sourceBranchRef} (${nextTip}).`,
    );
  }

  // Verify privileged preview workflows and release helpers in S match reviewed main before cutting R.
  await verifyTrustedWorkflowParity(
    root,
    sourceCommitSha,
    trustedWorkflowRevision,
    runner,
    options.trustedPaths ?? TRUSTED_PREVIEW_PATHS,
  );

  // Check out S detached so R is never on main or next.
  await mustRun('git', ['checkout', '--detach', sourceCommitSha], root, runner);

  const bump = await dependencies.prepare(root, version, 'release:preview', 'preview');
  const stageFiles = [...new Set(bump.files)];
  if (stageFiles.length === 0) {
    throw new Error('prepareRelease returned no versioned files to commit for R.');
  }

  await mustRun('git', ['add', '--', ...stageFiles], root, runner);
  await mustRun('git', ['commit', '-m', `chore(release): preview ${version}`], root, runner);

  const postStatus = await runner('git', ['status', '--porcelain'], root);
  if (postStatus.code !== 0 || postStatus.stdout.trim() !== '') {
    throw new Error(
      `Preview release cut refused: unexpected unstaged or untracked files remain after committing R:\n${postStatus.stdout}`,
    );
  }

  const releaseCommitSha = (await mustGitStdout(root, ['rev-parse', 'HEAD'], runner)).trim();
  const releaseTreeSha = (await mustGitStdout(root, ['rev-parse', 'HEAD^{tree}'], runner)).trim();
  const parentSha = (await mustGitStdout(root, ['rev-parse', 'HEAD^'], runner)).trim();
  if (parentSha.toLowerCase() !== sourceCommitSha.toLowerCase()) {
    throw new Error(
      `Detached release commit R (${releaseCommitSha}) parent ${parentSha} does not match S (${sourceCommitSha}).`,
    );
  }

  const previousManifestSha256 = options.previousManifestSha256 ??
    (await findLatestPriorPreviewManifest(root, version, runner))?.manifestSha256;

  const built = await buildPreviewTagManifest({
    root,
    version,
    stage,
    sourceCommitSha,
    releaseCommitSha,
    releaseTreeSha,
    trustedWorkflowRevision,
    denoVersion: options.denoVersion ?? '2.9.8',
    stableBaseSha: options.stableBaseSha,
    previousManifestSha256,
    includedPrs: options.includedPrs,
    excludedFeatures: options.excludedFeatures,
    reversions: options.reversions,
    migrationNotes: options.migrationNotes,
    sourceTestEvidence: options.sourceTestEvidence,
    externalPreviewPins: options.externalPreviewPins,
  });

  const tmpMsgDir = await Deno.makeTempDir({ prefix: 'netscript-preview-tag-msg-' });
  const msgPath = join(tmpMsgDir, 'manifest.json');
  try {
    await Deno.writeTextFile(msgPath, built.manifestJson);
    await mustRun('git', ['tag', '-a', tag, '-F', msgPath, releaseCommitSha], root, runner);
  } finally {
    await Deno.remove(tmpMsgDir, { recursive: true });
  }

  // Re-verify the created annotated tag fail-closed before pushing anything.
  const verified = await verifyPreviewTagIdentity(root, `refs/tags/${tag}`, runner, {
    expectedCommitSha: releaseCommitSha,
    verifyTrustedWorkflow: true,
    trustedPaths: options.trustedPaths ?? TRUSTED_PREVIEW_PATHS,
  });

  const pushed = !options.dryRun;
  if (pushed) {
    await mustRun('git', ['push', 'origin', `refs/tags/${tag}`], root, runner);
  }

  return {
    version,
    tag,
    sourceCommitSha,
    releaseCommitSha,
    releaseTreeSha,
    tagObjectSha: verified.tagObjectSha,
    manifestSha256: verified.manifestSha256,
    pushed,
  };
}

async function mustGitStdout(
  root: string,
  args: readonly string[],
  runner: ReleaseCommandRunner,
): Promise<string> {
  const result = await runner('git', args, root);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (exit ${result.code}): ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function assertFullSha(sha: string, field: string): void {
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
    throw new Error(`${field} must be a full Git SHA: ${sha || '<empty>'}`);
  }
}

function splitListInput(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\r\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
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

  const root = readFlag('--root') ?? Deno.cwd();
  const version = readFlag('--version') ?? '';
  const stage = parsePreviewStage(readFlag('--stage') ?? '');
  const sourceCommitSha = readFlag('--source-sha') ?? '';
  const trustedWorkflowRevision = readFlag('--workflow-rev') ?? '';
  const denoVersion = readFlag('--deno-version') ?? '2.9.8';
  const sourceBranchRef = readFlag('--source-branch-ref');
  const stableBaseSha = readFlag('--stable-base');
  const previousManifestSha256 = readFlag('--previous-manifest-sha');
  const output = readFlag('--output');
  const dryRun = args.includes('--dry-run');

  const includedPrs = [
    ...readFlags('--included-pr'),
    ...splitListInput(readFlag('--included-prs')),
  ];
  const excludedFeatures = [
    ...readFlags('--excluded-feature'),
    ...splitListInput(readFlag('--excluded-features')),
  ];
  const reversions = [
    ...readFlags('--reversion'),
    ...splitListInput(readFlag('--reversions')),
  ];
  const migrationNotes = [
    ...readFlags('--migration-note'),
    ...splitListInput(readFlag('--migration-notes')),
  ];
  const sourceTestEvidence = [
    ...readFlags('--test-evidence'),
    ...splitListInput(readFlag('--source-test-evidence')),
  ];

  const result = await cutPreviewRelease({
    root,
    version,
    stage,
    sourceCommitSha,
    trustedWorkflowRevision,
    denoVersion,
    sourceBranchRef,
    stableBaseSha,
    previousManifestSha256,
    includedPrs,
    excludedFeatures,
    reversions,
    migrationNotes,
    sourceTestEvidence,
    dryRun,
  });

  const serialized = `${JSON.stringify(result, null, 2)}\n`;
  if (output) {
    await Deno.mkdir(dirname(output), { recursive: true });
    await Deno.writeTextFile(output, serialized);
  }
  console.log(serialized);
}
