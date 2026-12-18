import { dirname, join } from 'jsr:@std/path@^1.0.0';
import { type BumpResult, type VersionBumpMode } from '../deps/bump-version.ts';
import { mustRun, type ReleaseCommandRunner, runCommand } from './command-runner.ts';
import { prepareRelease } from './prepare-release.ts';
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

export interface PreparePreviewBundleOptions {
  readonly root: string;
  readonly version: string;
  readonly stage: PreviewStage;
  readonly sourceCommitSha: string;
  readonly bundlePath: string;
}

export interface PreparePreviewBundleResult {
  readonly version: string;
  readonly sourceCommitSha: string;
  readonly releaseCommitSha: string;
  readonly releaseTreeSha: string;
  readonly bundlePath: string;
}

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
 * Unprivileged preparation helper executed inside `prepare-release-tree`
 * (`contents: read` only, zero secrets/OIDC): checks out candidate S detached,
 * runs `prepareRelease`, commits detached R with sole parent S, and writes a
 * single-commit git bundle (`S..HEAD`) for the reviewed-`main` `verify-and-tag` job.
 */
export async function preparePreviewBundle(
  options: PreparePreviewBundleOptions,
  dependencies: CutPreviewDependencies = defaultCutPreviewDependencies,
): Promise<PreparePreviewBundleResult> {
  const { root, version, stage, sourceCommitSha, bundlePath } = options;
  const runner = dependencies.runner;
  validatePreviewStageVersion(stage, version);
  assertFullSha(sourceCommitSha, 'sourceCommitSha');

  const status = await runner('git', ['status', '--porcelain'], root);
  if (status.code !== 0) {
    throw new Error(`git status --porcelain failed with exit ${status.code}.`);
  }
  if (status.stdout.trim() !== '') {
    throw new Error(
      'Preview release preparation refused: working tree is dirty; R must be prepared from a clean checkout.',
    );
  }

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
      `Preview release preparation refused: unexpected unstaged or untracked files remain after committing R:\n${postStatus.stdout}`,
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

  await Deno.mkdir(dirname(bundlePath), { recursive: true });
  await mustRun(
    'git',
    ['bundle', 'create', bundlePath, `${sourceCommitSha}..HEAD`],
    root,
    runner,
  );

  return {
    version,
    sourceCommitSha,
    releaseCommitSha,
    releaseTreeSha,
    bundlePath,
  };
}

/**
 * All-in-one local rehearsal helper: prepare detached release commit R, build
 * and attach the immutable RFC 0025 JSON manifest to annotated tag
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

  await verifyTrustedWorkflowParity(
    root,
    sourceCommitSha,
    trustedWorkflowRevision,
    runner,
    options.trustedPaths ?? TRUSTED_PREVIEW_PATHS,
  );

  const tmpBundleDir = await Deno.makeTempDir({ prefix: 'netscript-preview-bundle-' });
  let prepared: PreparePreviewBundleResult;
  try {
    prepared = await preparePreviewBundle(
      {
        root,
        version,
        stage,
        sourceCommitSha,
        bundlePath: join(tmpBundleDir, 'preview.bundle'),
      },
      dependencies,
    );
  } finally {
    await Deno.remove(tmpBundleDir, { recursive: true }).catch(() => {});
  }

  const previousManifestSha256 = options.previousManifestSha256 ??
    (await findLatestPriorPreviewManifest(root, version, runner))?.manifestSha256;

  let stableBaseSha = options.stableBaseSha;
  if (!stableBaseSha) {
    for (const mainRef of ['refs/remotes/origin/main', 'refs/heads/main']) {
      const mb = await runner('git', ['merge-base', mainRef, sourceCommitSha], root);
      if (mb.code === 0 && /^[0-9a-f]{40,64}$/i.test(mb.stdout.trim())) {
        stableBaseSha = mb.stdout.trim();
        break;
      }
    }
  }

  const built = await buildPreviewTagManifest({
    root,
    version,
    stage,
    sourceCommitSha,
    releaseCommitSha: prepared.releaseCommitSha,
    releaseTreeSha: prepared.releaseTreeSha,
    trustedWorkflowRevision,
    denoVersion: options.denoVersion ?? '2.9.8',
    stableBaseSha,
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
    await mustRun(
      'git',
      ['tag', '-a', tag, '-F', msgPath, prepared.releaseCommitSha],
      root,
      runner,
    );
  } finally {
    await Deno.remove(tmpMsgDir, { recursive: true }).catch(() => {});
  }

  const verified = await verifyPreviewTagIdentity(root, `refs/tags/${tag}`, runner, {
    expectedCommitSha: prepared.releaseCommitSha,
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
    releaseCommitSha: prepared.releaseCommitSha,
    releaseTreeSha: prepared.releaseTreeSha,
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

if (import.meta.main) {
  const args = Deno.args;
  const readFlag = (name: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const root = readFlag('--root') ?? Deno.cwd();
  const version = readFlag('--version') ?? '';
  const stage = parsePreviewStage(readFlag('--stage') ?? '');
  const sourceCommitSha = readFlag('--source-sha') ?? '';
  const bundlePath = readFlag('--bundle-out');
  const output = readFlag('--output');

  if (!bundlePath) {
    throw new Error(
      'cut-preview.ts CLI requires --bundle-out <path> (run inside unprivileged prepare-release-tree).',
    );
  }

  const result = await preparePreviewBundle({
    root,
    version,
    stage,
    sourceCommitSha,
    bundlePath,
  });

  const serialized = `${JSON.stringify(result, null, 2)}\n`;
  if (output) {
    await Deno.mkdir(dirname(output), { recursive: true });
    await Deno.writeTextFile(output, serialized);
  }
  console.log(serialized);
}
