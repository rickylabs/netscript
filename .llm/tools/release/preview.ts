import { parseSemver } from './semver.ts';
import { readRegistryVersions, validateStableTarget } from './registry-versions.ts';
import { checkJsrPublishBudget, type PublishBudget } from './check-jsr-publish-budget.ts';
import { discoverWorkspaceMembers, type PublishableMember } from './publish-workspace.ts';
import { runCommand } from './command-runner.ts';
import {
  formatPreviewTag,
  parsePreviewStage,
  parsePreviewTagVersion,
  PREVIEW_TAG_PREFIX,
  type PreviewStage,
  validatePreviewStageVersion,
} from './preview-stage.ts';
import {
  buildPreviewTagManifest,
  computeTopologicalPublishOrder,
  extractCommitTreeToTemp,
  findLatestPriorPreviewManifest,
  type PreviewMemberManifestEntry,
  type PreviewTagManifest,
  type PreviewTagVerificationResult,
  TRUSTED_PREVIEW_PATHS,
  verifyPreviewTagIdentity,
  verifyTrustedWorkflowParity,
} from './preview-manifest.ts';

export {
  buildPreviewTagManifest,
  computeTopologicalPublishOrder,
  extractCommitTreeToTemp,
  findLatestPriorPreviewManifest,
  formatPreviewTag,
  parsePreviewStage,
  parsePreviewTagVersion,
  PREVIEW_TAG_PREFIX,
  type PreviewMemberManifestEntry,
  type PreviewStage,
  type PreviewTagManifest,
  type PreviewTagVerificationResult,
  TRUSTED_PREVIEW_PATHS,
  validatePreviewStageVersion,
  verifyPreviewTagIdentity,
  verifyTrustedWorkflowParity,
};

export interface PreviewAllocationRequest {
  readonly targetCore: string;
  readonly stage: PreviewStage;
  /** Required only when `stage === 'rc-canary'`, e.g. `1` for `0.1.0-rc.1.canary.M`. */
  readonly rcBaseOrdinal?: number;
  /** Optional pending-cut quota reservation (attempts reserved for concurrent `main` cuts). */
  readonly reserveAttempts?: number;
  /** When set, verifies JSR rolling quota for all members + `reserveAttempts` before returning. */
  readonly jsrApiToken?: string;
}

export interface PreviewVersionDependencies {
  readonly discoverMembers: (root: string) => Promise<readonly PublishableMember[]>;
  readonly readRegistryVersions: (packageName: string) => Promise<readonly string[] | null>;
  readonly listPreviewTags: (root: string) => Promise<readonly string[]>;
  readonly checkBudget?: (
    token: string,
    requiredAttempts: number,
    reserveAttempts: number,
  ) => Promise<PublishBudget>;
}

const defaultPreviewDependencies: PreviewVersionDependencies = {
  discoverMembers: discoverWorkspaceMembers,
  readRegistryVersions,
  listPreviewTags: (root) => listPreviewTags(root, false),
  checkBudget: (token, requiredAttempts, reserveAttempts) =>
    checkJsrPublishBudget(token, requiredAttempts, {
      scope: 'netscript',
      reserveAttempts,
      label: 'Preview',
    }),
};

/** Validate the preview allocation input and return the canonical version regex for that stage. */
export function buildPreviewVersionPattern(request: PreviewAllocationRequest): RegExp {
  validateStableTarget(request.targetCore);
  const core = escapeRegExp(request.targetCore);
  switch (request.stage) {
    case 'alpha':
    case 'beta':
    case 'rc':
      if (request.rcBaseOrdinal !== undefined) {
        throw new Error(
          `--rc-base is only valid when stage is 'rc-canary' (got ${request.stage}).`,
        );
      }
      return new RegExp(`^${core}-${request.stage}\\.(0|[1-9]\\d*)$`);
    case 'rc-canary': {
      const base = request.rcBaseOrdinal;
      if (base === undefined || !Number.isInteger(base) || base <= 0) {
        throw new Error(
          `stage 'rc-canary' requires a positive integer rcBaseOrdinal (e.g. 1 for ${request.targetCore}-rc.1.canary.M).`,
        );
      }
      return new RegExp(`^${core}-rc\\.${base}\\.canary\\.(0|[1-9]\\d*)$`);
    }
  }
}

/** Format a preview version string and verify it parses cleanly with `parseSemver`. */
export function formatPreviewVersion(
  request: PreviewAllocationRequest,
  ordinal: number,
): string {
  if (!Number.isInteger(ordinal) || ordinal <= 0) {
    throw new Error(`Preview ordinal must be a positive integer: ${ordinal}`);
  }
  const version = request.stage === 'rc-canary'
    ? `${request.targetCore}-rc.${request.rcBaseOrdinal}.canary.${ordinal}`
    : `${request.targetCore}-${request.stage}.${ordinal}`;
  parseSemver(version);
  validatePreviewStageVersion(request.stage, version);
  return version;
}

/**
 * Allocate the next immutable preview version across every publishable workspace
 * member (including yanked JSR versions and existing `preview-*` tags).
 *
 * Refuses empty inventory, unverified quota reservations, or tag/version collision
 * and guarantees monotonic progression within `(targetCore, stage[, rcBaseOrdinal])`.
 */
export async function derivePreviewVersion(
  root: string,
  request: PreviewAllocationRequest,
  dependencies: PreviewVersionDependencies = defaultPreviewDependencies,
): Promise<{ readonly version: string; readonly tag: string }> {
  const pattern = buildPreviewVersionPattern(request);
  const reserveAttempts = request.reserveAttempts ?? 0;
  if (!Number.isInteger(reserveAttempts) || reserveAttempts < 0) {
    throw new Error(`reserveAttempts must be a non-negative integer, got: ${reserveAttempts}`);
  }
  if (reserveAttempts > 0 && request.jsrApiToken === undefined) {
    throw new Error(
      `Preview allocation refused: reserveAttempts (${reserveAttempts}) requires a JSR rolling-quota check with JSR_API_TOKEN.`,
    );
  }

  const members = await dependencies.discoverMembers(root);
  if (members.length === 0) {
    throw new Error('Cannot derive a preview version for an empty publish set.');
  }

  if (request.jsrApiToken !== undefined) {
    const checkBudget = dependencies.checkBudget ?? defaultPreviewDependencies.checkBudget!;
    await checkBudget(request.jsrApiToken, members.length, reserveAttempts);
  }

  const observed = new Set<string>();
  for (const member of members) {
    const versions = await dependencies.readRegistryVersions(member.name);
    for (const version of versions ?? []) observed.add(version);
  }

  const existingTags = new Set<string>();
  for (const rawTag of await dependencies.listPreviewTags(root)) {
    existingTags.add(rawTag);
    if (rawTag.startsWith(PREVIEW_TAG_PREFIX)) {
      observed.add(rawTag.slice(PREVIEW_TAG_PREFIX.length));
    }
  }

  let maximum = 0;
  for (const version of observed) {
    const match = pattern.exec(version);
    if (match) maximum = Math.max(maximum, Number(match[1]));
  }

  const nextVersion = formatPreviewVersion(request, maximum + 1);
  const nextTag = formatPreviewTag(nextVersion);
  if (observed.has(nextVersion) || existingTags.has(nextTag)) {
    throw new Error(`Preview version/tag collision detected for ${nextVersion} (${nextTag}).`);
  }
  return { version: nextVersion, tag: nextTag };
}

/** List local `preview-*` tags and optionally query `origin` remote tags to close remote-only collisions. */
export async function listPreviewTags(
  root: string,
  includeRemote = false,
): Promise<readonly string[]> {
  const tags = new Set<string>();
  const local = await runCommand('git', ['tag', '--list', `${PREVIEW_TAG_PREFIX}*`], root);
  if (local.code !== 0) throw new Error(`git tag --list failed with exit ${local.code}.`);
  for (const line of local.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) tags.add(trimmed);
  }

  if (includeRemote) {
    const remote = await runCommand(
      'git',
      ['ls-remote', '--tags', 'origin', `refs/tags/${PREVIEW_TAG_PREFIX}*`],
      root,
    );
    if (remote.code !== 0) {
      throw new Error(
        `git ls-remote --tags origin failed with exit ${remote.code}: ${remote.stderr.trim()}`,
      );
    }
    for (const line of remote.stdout.split(/\r?\n/)) {
      const match = /\trefs\/tags\/(preview-[^\s^]+)$/.exec(line.trim());
      if (match) tags.add(match[1]);
    }
  }

  return [...tags].sort();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseKeyValueFlags(entries: readonly string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0) {
      throw new Error(`Expected key=value pair, got: ${entry}`);
    }
    map[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return map;
}

if (import.meta.main) {
  const [command, ...rest] = Deno.args;
  const readFlag = (name: string): string | undefined => {
    const idx = rest.indexOf(name);
    return idx >= 0 ? rest[idx + 1] : undefined;
  };
  const readFlags = (name: string): string[] => {
    const values: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === name && rest[i + 1] !== undefined) {
        values.push(rest[++i]);
      }
    }
    return values;
  };
  const root = readFlag('--root') ?? Deno.cwd();

  if (command === 'allocate') {
    const targetCore = readFlag('--target') ?? '';
    const stage = parsePreviewStage(readFlag('--stage') ?? '');
    const rcBaseRaw = readFlag('--rc-base');
    const rcBaseOrdinal = rcBaseRaw !== undefined ? Number(rcBaseRaw) : undefined;
    const reserveRaw = readFlag('--reserve-attempts');
    const reserveAttempts = reserveRaw !== undefined ? Number(reserveRaw) : 0;
    const candidateSha = readFlag('--candidate-sha');
    const skipBudgetCheck = rest.includes('--skip-budget-check');
    const includeRemoteTags = rest.includes('--include-remote-tags');
    if (skipBudgetCheck && reserveRaw !== undefined) {
      throw new Error('--skip-budget-check cannot be combined with --reserve-attempts.');
    }
    const jsrApiToken = skipBudgetCheck ? undefined : (Deno.env.get('JSR_API_TOKEN') ?? '');
    // When --candidate-sha is provided (controller running on reviewed main), inspect S's
    // member list via read-only git archive extraction without ever checking out S into root.
    const memberRoot = candidateSha ? await extractCommitTreeToTemp(root, candidateSha) : root;
    try {
      const allocated = await derivePreviewVersion(
        root,
        {
          targetCore,
          stage,
          rcBaseOrdinal,
          reserveAttempts,
          ...(jsrApiToken !== undefined ? { jsrApiToken } : {}),
        },
        {
          ...defaultPreviewDependencies,
          discoverMembers: () => discoverWorkspaceMembers(memberRoot),
          listPreviewTags: (r) => listPreviewTags(r, includeRemoteTags),
        },
      );
      const prior = await findLatestPriorPreviewManifest(root, allocated.version);
      const output = readFlag('--output');
      const payload = {
        ...allocated,
        ...(prior ? { previousTag: prior.tag, previousManifestSha256: prior.manifestSha256 } : {}),
      };
      const serialized = `${JSON.stringify(payload)}\n`;
      if (output) await Deno.writeTextFile(output, serialized);
      console.log(JSON.stringify(payload));
    } finally {
      if (candidateSha) {
        await Deno.remove(memberRoot, { recursive: true }).catch(() => {});
      }
    }
  } else if (command === 'verify-tag') {
    const tag = readFlag('--tag') ?? '';
    const expectedCommitSha = readFlag('--expected-commit');
    const verifyTrustedWorkflow = rest.includes('--verify-trusted-workflow');
    const verified = await verifyPreviewTagIdentity(root, tag, runCommand, {
      ...(expectedCommitSha ? { expectedCommitSha } : {}),
      verifyTrustedWorkflow,
    });
    const output = readFlag('--output');
    const serialized = `${JSON.stringify(verified, null, 2)}\n`;
    if (output) await Deno.writeTextFile(output, serialized);
    console.log(JSON.stringify(verified, null, 2));
  } else if (command === 'verify-trusted-workflow') {
    const candidateSha = readFlag('--candidate-sha') ?? '';
    const trustedRev = readFlag('--trusted-rev') ?? '';
    await verifyTrustedWorkflowParity(root, candidateSha, trustedRev);
    console.log(JSON.stringify({ ok: true, candidateSha, trustedWorkflowRevision: trustedRev }));
  } else if (command === 'build-manifest') {
    const built = await buildPreviewTagManifest({
      root,
      version: readFlag('--version') ?? '',
      stage: parsePreviewStage(readFlag('--stage') ?? ''),
      sourceCommitSha: readFlag('--source-sha') ?? '',
      releaseCommitSha: readFlag('--release-sha') ?? '',
      releaseTreeSha: readFlag('--tree-sha') ?? '',
      trustedWorkflowRevision: readFlag('--workflow-rev') ?? '',
      denoVersion: readFlag('--deno-version') ?? '2.9.8',
      stableBaseSha: readFlag('--stable-base'),
      previousManifestSha256: readFlag('--previous-manifest-sha'),
      includedPrs: readFlags('--included-pr'),
      excludedFeatures: readFlags('--excluded-feature'),
      reversions: readFlags('--reversion'),
      migrationNotes: readFlags('--migration-note'),
      sourceTestEvidence: readFlags('--test-evidence'),
      externalPreviewPins: parseKeyValueFlags(readFlags('--external-pin')),
    });
    const output = readFlag('--output');
    if (output) {
      await Deno.writeTextFile(output, built.manifestJson);
    } else {
      console.log(built.manifestJson.trimEnd());
    }
  } else {
    console.error(
      'Usage: preview.ts <allocate|verify-tag|verify-trusted-workflow|build-manifest> [flags]',
    );
    Deno.exit(1);
  }
}
