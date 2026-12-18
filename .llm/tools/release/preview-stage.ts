import { parseSemver } from '../deps/bump-version.ts';

export type PreviewStage = 'alpha' | 'beta' | 'rc' | 'rc-canary';

export const PREVIEW_TAG_PREFIX = 'preview-';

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

/** Validate that a declared preview stage matches the prerelease structure of `version`. */
export function validatePreviewStageVersion(stage: PreviewStage, version: string): void {
  const parsed = parseSemver(version);
  const pre = parsed.prerelease;
  const isPositiveInt = (part: string | undefined): boolean =>
    part !== undefined && /^[1-9]\d*$/.test(part);

  switch (stage) {
    case 'alpha':
    case 'beta':
    case 'rc':
      if (pre.length !== 2 || pre[0] !== stage || !isPositiveInt(pre[1])) {
        throw new Error(
          `Preview stage '${stage}' is inconsistent with version '${version}' (expected X.Y.Z-${stage}.<N>).`,
        );
      }
      return;
    case 'rc-canary':
      if (
        pre.length !== 4 ||
        pre[0] !== 'rc' ||
        !isPositiveInt(pre[1]) ||
        pre[2] !== 'canary' ||
        !isPositiveInt(pre[3])
      ) {
        throw new Error(
          `Preview stage 'rc-canary' is inconsistent with version '${version}' (expected X.Y.Z-rc.<N>.canary.<M>).`,
        );
      }
      return;
  }
}

/** Parse a CLI preview stage string fail-closed. */
export function parsePreviewStage(value: string): PreviewStage {
  if (value === 'alpha' || value === 'beta' || value === 'rc' || value === 'rc-canary') {
    return value;
  }
  throw new Error(
    `Unsupported preview stage '${value}'. Expected alpha | beta | rc | rc-canary.`,
  );
}
