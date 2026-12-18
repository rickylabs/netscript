import { parseSemver } from '../deps/bump-version.ts';
import { readRegistryVersions, validateStableTarget } from './canary.ts';
import { checkJsrPublishBudget, type PublishBudget } from './check-jsr-publish-budget.ts';
import { discoverWorkspaceMembers, type PublishableMember } from './publish-workspace.ts';
import { runCommand } from './prepare-release.ts';
import {
  buildPreviewTagManifest,
  computeTopologicalPublishOrder,
  type PreviewMemberManifestEntry,
  type PreviewTagManifest,
  type PreviewTagVerificationResult,
  verifyPreviewTagIdentity,
} from './preview-manifest.ts';

export {
  buildPreviewTagManifest,
  computeTopologicalPublishOrder,
  type PreviewMemberManifestEntry,
  type PreviewTagManifest,
  type PreviewTagVerificationResult,
  verifyPreviewTagIdentity,
};

export type PreviewStage = 'alpha' | 'beta' | 'rc' | 'rc-canary';

export const PREVIEW_TAG_PREFIX = 'preview-';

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
  listPreviewTags,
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
  return version;
}

/** Derive the immutable preview tag (`preview-<version>` — never `v*`). */
export function formatPreviewTag(version: string): string {
  parseSemver(version);
  if (!version.includes('-')) {
    throw new Error(`Preview tag requires a prerelease version, got stable version: ${version}`);
  }
  return `${PREVIEW_TAG_PREFIX}${version}`;
}

/** Parse and validate the exact prerelease version encoded in a `preview-*` tag. */
export function parsePreviewTagVersion(tag: string): string {
  const normalized = tag.startsWith('refs/tags/') ? tag.slice('refs/tags/'.length) : tag;
  if (!normalized.startsWith(PREVIEW_TAG_PREFIX)) {
    throw new Error(
      `Preview publisher requires a refs/tags/${PREVIEW_TAG_PREFIX}* tag (never v*); got: ${tag}`,
    );
  }
  const version = normalized.slice(PREVIEW_TAG_PREFIX.length);
  parseSemver(version);
  if (!version.includes('-')) {
    throw new Error(`Preview tag ${tag} does not carry a prerelease suffix: ${version}`);
  }
  return version;
}

/**
 * Allocate the next immutable preview version across every publishable workspace
 * member (including yanked JSR versions and existing `preview-*` tags).
 *
 * Refuses empty inventory or tag/version collision and guarantees monotonic
 * progression within `(targetCore, stage[, rcBaseOrdinal])`.
 */
export async function derivePreviewVersion(
  root: string,
  request: PreviewAllocationRequest,
  dependencies: PreviewVersionDependencies = defaultPreviewDependencies,
): Promise<{ readonly version: string; readonly tag: string }> {
  const pattern = buildPreviewVersionPattern(request);
  const members = await dependencies.discoverMembers(root);
  if (members.length === 0) {
    throw new Error('Cannot derive a preview version for an empty publish set.');
  }

  if (request.jsrApiToken !== undefined) {
    const checkBudget = dependencies.checkBudget ?? defaultPreviewDependencies.checkBudget!;
    await checkBudget(request.jsrApiToken, members.length, request.reserveAttempts ?? 0);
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

async function listPreviewTags(root: string): Promise<readonly string[]> {
  const result = await runCommand('git', ['tag', '--list', `${PREVIEW_TAG_PREFIX}*`], root);
  if (result.code !== 0) throw new Error(`git tag --list failed with exit ${result.code}.`);
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseStage(value: string): PreviewStage {
  if (value === 'alpha' || value === 'beta' || value === 'rc' || value === 'rc-canary') {
    return value;
  }
  throw new Error(`Unsupported preview stage '${value}'. Expected alpha | beta | rc | rc-canary.`);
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
    const stage = parseStage(readFlag('--stage') ?? '');
    const rcBaseRaw = readFlag('--rc-base');
    const rcBaseOrdinal = rcBaseRaw !== undefined ? Number(rcBaseRaw) : undefined;
    const reserveRaw = readFlag('--reserve-attempts');
    const reserveAttempts = reserveRaw !== undefined ? Number(reserveRaw) : 0;
    const checkBudgetFlag = rest.includes('--check-budget');
    const jsrApiToken = checkBudgetFlag ? (Deno.env.get('JSR_API_TOKEN') ?? '') : undefined;
    const allocated = await derivePreviewVersion(root, {
      targetCore,
      stage,
      rcBaseOrdinal,
      reserveAttempts,
      ...(jsrApiToken !== undefined ? { jsrApiToken } : {}),
    });
    console.log(JSON.stringify(allocated));
  } else if (command === 'verify-tag') {
    const tag = readFlag('--tag') ?? '';
    const verified = await verifyPreviewTagIdentity(root, tag);
    console.log(JSON.stringify(verified, null, 2));
  } else if (command === 'build-manifest') {
    const built = await buildPreviewTagManifest({
      root,
      version: readFlag('--version') ?? '',
      stage: parseStage(readFlag('--stage') ?? ''),
      sourceCommitSha: readFlag('--source-sha') ?? '',
      releaseCommitSha: readFlag('--release-sha') ?? '',
      releaseTreeSha: readFlag('--tree-sha') ?? '',
      trustedWorkflowRevision: readFlag('--workflow-rev') ?? '',
      denoVersion: readFlag('--deno-version') ?? '2.9.8',
      stableBaseSha: readFlag('--stable-base'),
      previousManifestSha256: readFlag('--previous-manifest-sha'),
      includedPrs: readFlags('--included-pr'),
      excludedFeatures: readFlags('--excluded-feature'),
      migrationNotes: readFlags('--migration-note'),
    });
    const output = readFlag('--output');
    if (output) await Deno.writeTextFile(output, built.manifestJson);
    console.log(JSON.stringify({ manifestSha256: built.manifestSha256 }));
  } else {
    throw new Error('Usage: preview.ts <allocate|verify-tag|build-manifest> [options]');
  }
}
