import { dirname, join } from 'jsr:@std/path@^1.0.0';
import { mustRun, type ReleaseCommandRunner, runCommand } from './command-runner.ts';
import {
  CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS,
  isAllowedPreparedReleaseDiffPath,
} from './generated-outputs.ts';
import {
  buildPreviewTagManifest,
  extractCommitTreeToTemp,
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

export interface TagPreviewBundleOptions {
  readonly root: string;
  readonly bundlePath: string;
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

export interface TagPreviewBundleResult {
  readonly version: string;
  readonly tag: string;
  readonly sourceCommitSha: string;
  readonly releaseCommitSha: string;
  readonly releaseTreeSha: string;
  readonly stableBaseSha?: string;
  readonly tagObjectSha: string;
  readonly manifestSha256: string;
  readonly pushed: boolean;
}

/**
 * Pure reviewed-`main` tagger executed under `contents: write`:
 * - Never checks out or executes any code from candidate S or prepared commit R.
 * - Imports detached commit R from the git bundle produced by the unprivileged
 *   `prepare-release-tree` job.
 * - Verifies R has sole parent S (reachable from `origin/next`), R is detached
 *   off `main` and `next`, the `S..R` diff touches ONLY allowed release-version,
 *   lock, and generated-asset paths, and `TRUSTED_PREVIEW_PATHS` in R match
 *   `trustedWorkflowRevision` on reviewed `main` byte-for-byte.
 * - Extracts R's git tree strictly as data (JSON/hash reads) to construct the
 *   complete RFC 0025 JSON manifest (including auto-derived `stableBaseSha` from
 *   `git merge-base`), attaches it to annotated tag `preview-<version>`, runs
 *   `verifyPreviewTagIdentity`, and pushes ONLY `refs/tags/preview-<version>`.
 */
export async function tagPreparedPreviewBundle(
  options: TagPreviewBundleOptions,
  runner: ReleaseCommandRunner = runCommand,
): Promise<TagPreviewBundleResult> {
  const { root, bundlePath, version, stage, sourceCommitSha, trustedWorkflowRevision } = options;
  validatePreviewStageVersion(stage, version);
  const tag = formatPreviewTag(version);
  assertFullSha(sourceCommitSha, 'sourceCommitSha');
  assertFullSha(trustedWorkflowRevision, 'trustedWorkflowRevision');

  // Verify candidate S is reachable from protected origin/next.
  const sourceBranchRef = options.sourceBranchRef ?? 'refs/remotes/origin/next';
  const nextTipRes = await runner(
    'git',
    ['rev-parse', '--verify', '--quiet', sourceBranchRef],
    root,
  );
  if (nextTipRes.code !== 0) {
    throw new Error(
      `Preview tagging refused: required source branch ref '${sourceBranchRef}' is not present.`,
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
      `Preview tagging refused: candidate S (${sourceCommitSha}) is not reachable from ${sourceBranchRef} (${nextTip}).`,
    );
  }

  // Import detached commit R from bundle without touching HEAD or the working tree.
  const tempRef = `refs/netscript-preview-staging/${tag}`;
  await mustRun('git', ['fetch', '--no-tags', bundlePath, `HEAD:${tempRef}`], root, runner);

  try {
    const releaseCommitSha = (await mustGitStdout(root, ['rev-parse', tempRef], runner)).trim();
    const releaseTreeSha = (
      await mustGitStdout(root, ['rev-parse', `${tempRef}^{tree}`], runner)
    ).trim();
    const parentsRaw = (
      await mustGitStdout(root, ['show', '-s', '--format=%P', releaseCommitSha], runner)
    ).trim();
    const parents = parentsRaw ? parentsRaw.split(/\s+/) : [];
    if (parents.length !== 1 || parents[0].toLowerCase() !== sourceCommitSha.toLowerCase()) {
      throw new Error(
        `Prepared bundle commit R (${releaseCommitSha}) must have sole parent S (${sourceCommitSha}), found [${
          parents.join(', ')
        }].`,
      );
    }

    // Fail closed if S..R modified anything outside allowed version/lock/generated-asset files.
    // Disable rename detection and use NUL-delimited `--name-status` so a rename cannot hide a
    // deleted source file behind an allowed destination path, and so newly created files can be
    // distinguished from in-place updates.
    const diffStatusRaw = await mustGitStdout(
      root,
      ['diff', '--no-renames', '--name-status', '-z', sourceCommitSha, releaseCommitSha],
      runner,
    );
    const diffEntries = parseNulNameStatus(diffStatusRaw);
    if (diffEntries.length === 0) {
      throw new Error(
        `Prepared commit R (${releaseCommitSha}) has an empty diff against S (${sourceCommitSha}).`,
      );
    }
    const disallowed = diffEntries
      .map((entry) => entry.path)
      .filter((path) => !isAllowedPreparedReleaseDiffPath(path));
    if (disallowed.length > 0) {
      throw new Error(
        `Prepared commit R modified disallowed non-release path(s): ${disallowed.join(', ')}`,
      );
    }
    const crossTrainOptionalSet = new Set(CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS);
    const invalidOptional = diffEntries
      .filter((entry) => {
        const normalized = entry.path.replace(/\\/g, '/').replace(/^\.\//, '');
        return crossTrainOptionalSet.has(normalized) && entry.status !== 'M';
      })
      .map((entry) => `${entry.status} ${entry.path}`);
    if (invalidOptional.length > 0) {
      throw new Error(
        `Prepared commit R may only update existing cross-train optional path(s) in place, found: ${
          invalidOptional.join(', ')
        }`,
      );
    }

    // Verify every privileged workflow and release helper in R matches reviewed main byte-for-byte.
    await verifyTrustedWorkflowParity(
      root,
      releaseCommitSha,
      trustedWorkflowRevision,
      runner,
      options.trustedPaths ?? TRUSTED_PREVIEW_PATHS,
    );

    // Derive stableBaseSha from merge-base against origin/main (or main) when not explicitly provided.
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

    const previousManifestSha256 = options.previousManifestSha256 ??
      (await findLatestPriorPreviewManifest(root, version, runner))?.manifestSha256;

    // Extract R's git tree strictly as read-only data to compute member digests and manifest.
    const extractedDir = await extractCommitTreeToTemp(root, releaseCommitSha, runner);
    let built;
    try {
      built = await buildPreviewTagManifest({
        root: extractedDir,
        version,
        stage,
        sourceCommitSha,
        releaseCommitSha,
        releaseTreeSha,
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
    } finally {
      await Deno.remove(extractedDir, { recursive: true }).catch(() => {});
    }

    const tmpMsgDir = await Deno.makeTempDir({ prefix: 'netscript-preview-tag-msg-' });
    const msgPath = join(tmpMsgDir, 'manifest.json');
    try {
      await Deno.writeTextFile(msgPath, built.manifestJson);
      await mustRun('git', ['tag', '-a', tag, '-F', msgPath, releaseCommitSha], root, runner);
    } finally {
      await Deno.remove(tmpMsgDir, { recursive: true }).catch(() => {});
    }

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
      ...(stableBaseSha ? { stableBaseSha } : {}),
      tagObjectSha: verified.tagObjectSha,
      manifestSha256: verified.manifestSha256,
      pushed,
    };
  } finally {
    await runner('git', ['update-ref', '-d', tempRef], root);
  }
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

function parseNulNameStatus(raw: string): readonly {
  readonly status: string;
  readonly path: string;
}[] {
  if (raw === '') return [];
  const tokens = raw.split('\0');
  if (tokens.at(-1) === '') tokens.pop();
  if (tokens.length % 2 !== 0) {
    throw new Error(`Malformed NUL-delimited git diff --name-status output (odd token count).`);
  }
  const entries: { readonly status: string; readonly path: string }[] = [];
  for (let index = 0; index < tokens.length; index += 2) {
    const status = tokens[index];
    const path = tokens[index + 1];
    if (!status || !path || status.startsWith('R') || status.startsWith('C')) {
      throw new Error(
        `Unexpected git diff --no-renames --name-status entry: status=${status} path=${path}`,
      );
    }
    entries.push({ status, path });
  }
  return entries;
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

function parseExternalPinsInput(
  repeated: readonly string[],
  combined: string | undefined,
): Record<string, string> {
  const entries = [...repeated, ...splitListInput(combined)];
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0) {
      throw new Error(`Expected external preview pin as key=value, got: ${entry}`);
    }
    result[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
  }
  return result;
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
  const bundlePath = readFlag('--bundle') ?? '';
  if (!bundlePath) throw new Error('--bundle <path> is required.');
  const version = readFlag('--version') ?? '';
  const stage = parsePreviewStage(readFlag('--stage') ?? '');
  const sourceCommitSha = readFlag('--source-sha') ?? '';
  const trustedWorkflowRevision = readFlag('--workflow-rev') ?? '';
  const denoVersion = readFlag('--deno-version') ?? '2.9.8';
  const sourceBranchRef = readFlag('--source-branch-ref');
  const stableBaseSha = readFlag('--stable-base') || undefined;
  const previousManifestSha256 = readFlag('--previous-manifest-sha') || undefined;
  const output = readFlag('--output');
  const dryRun = args.includes('--dry-run');

  const result = await tagPreparedPreviewBundle({
    root,
    bundlePath,
    version,
    stage,
    sourceCommitSha,
    trustedWorkflowRevision,
    denoVersion,
    sourceBranchRef,
    stableBaseSha,
    previousManifestSha256,
    includedPrs: [...readFlags('--included-pr'), ...splitListInput(readFlag('--included-prs'))],
    excludedFeatures: [
      ...readFlags('--excluded-feature'),
      ...splitListInput(readFlag('--excluded-features')),
    ],
    reversions: [...readFlags('--reversion'), ...splitListInput(readFlag('--reversions'))],
    migrationNotes: [
      ...readFlags('--migration-note'),
      ...splitListInput(readFlag('--migration-notes')),
    ],
    sourceTestEvidence: [
      ...readFlags('--test-evidence'),
      ...splitListInput(readFlag('--source-test-evidence')),
    ],
    externalPreviewPins: parseExternalPinsInput(
      readFlags('--external-pin'),
      readFlag('--external-pins'),
    ),
    dryRun,
  });

  const serialized = `${JSON.stringify(result, null, 2)}\n`;
  if (output) {
    await Deno.mkdir(dirname(output), { recursive: true });
    await Deno.writeTextFile(output, serialized);
  }
  console.log(serialized);
}
