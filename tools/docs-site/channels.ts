/**
 * Multi-channel documentation release metadata and URL rewriting helpers.
 *
 * Maps NetScript's locked semver release trains onto three GitHub Pages mounts:
 * - `stable` (`/netscript/`): latest non-prerelease release tag (`vX.Y.Z`)
 * - `canary` (`/netscript/canary/`): latest `main` canary train (`vX.Y.Z-canary.N`) above stable
 * - `next`   (`/netscript/next/`): latest `next` preview train (`vX.Y.Z-(alpha|beta|rc).N`) above stable
 *
 * @module
 */

export type DocsChannelId = 'stable' | 'canary' | 'next';

export interface DocsChannelEntry {
  readonly id: DocsChannelId;
  readonly label: string;
  readonly version: string;
  /** Pathname mount on the Pages host (e.g. `/netscript/`, `/netscript/canary/`). */
  readonly mountPath: string;
  /** Canonical absolute URL for static HTML links (avoids Lume `base_path` double-prefixing). */
  readonly href: string;
  readonly description: string;
}

export interface DocsVersionsManifest {
  readonly schemaVersion: 1;
  readonly channels: readonly DocsChannelEntry[];
}

export interface ResolvedChannelTags {
  readonly stableTag?: string;
  readonly stableVersion: string;
  readonly canaryTag?: string;
  readonly canaryVersion: string;
  readonly nextTag?: string;
  readonly nextVersion: string;
}

const VALID_CHANNELS = new Set<DocsChannelId>(['stable', 'canary', 'next']);
const STABLE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
const CANARY_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)-canary\.(\d+)$/;
const NEXT_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)-(alpha|beta|rc)\.(\d+)(?:\.canary\.(\d+))?$/;
const PREVIEW_NEXT_TAG_RE =
  /^preview-(\d+)\.(\d+)\.(\d+)-(alpha|beta|rc)\.(\d+)(?:\.canary\.(\d+))?$/;
const NEXT_STAGE_RANK: Record<string, number> = { alpha: 1, beta: 2, rc: 3 };

/** Read an optional environment variable without failing in sandboxes lacking `--allow-env`. */
export function readOptionalEnv(name: string): string | undefined {
  if (Deno.permissions.querySync({ name: 'env', variable: name }).state !== 'granted') {
    return undefined;
  }
  return Deno.env.get(name);
}

/** Parse and validate `DOCS_CHANNEL`, defaulting to `stable`. */
export function parseDocsChannel(raw?: string): DocsChannelId {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return 'stable';
  if (VALID_CHANNELS.has(value as DocsChannelId)) return value as DocsChannelId;
  throw new TypeError(`Invalid DOCS_CHANNEL "${raw}": expected stable, canary, or next.`);
}

/** Resolve the site base URL for Lume `location`, keeping `defaultUrl` when unset. */
export function resolveDocsSiteBaseUrl(defaultUrl: string, envBaseUrl?: string): URL {
  const candidate = (envBaseUrl ?? '').trim() || defaultUrl;
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError(`Invalid DOCS_SITE_BASE_URL protocol: ${parsed.protocol}`);
  }
  if (!parsed.pathname.endsWith('/')) {
    parsed.pathname = `${parsed.pathname}/`;
  }
  return parsed;
}

/** Ensure a root mount path begins and ends with `/`. */
export function normalizeMountPath(raw?: string, fallback = '/netscript/'): string {
  const value = (raw ?? '').trim() || fallback;
  const withLead = value.startsWith('/') ? value : `/${value}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

/** Build the default 3-channel navigation entries for a given Pages site origin and root mount. */
export function buildDefaultChannels(
  siteOrigin: string,
  rootPath: string,
  releaseVersion: string,
  overrides?: Partial<Record<DocsChannelId, string>>,
): readonly DocsChannelEntry[] {
  const origin = siteOrigin.replace(/\/+$/, '');
  const root = normalizeMountPath(rootPath);
  const canaryMount = `${root}canary/`;
  const nextMount = `${root}next/`;
  return [
    {
      id: 'stable',
      label: 'Stable',
      version: overrides?.stable ?? `v${releaseVersion}`,
      mountPath: root,
      href: `${origin}${root}`,
      description: 'Latest stable release',
    },
    {
      id: 'canary',
      label: 'Canary',
      version: overrides?.canary ?? 'main',
      mountPath: canaryMount,
      href: `${origin}${canaryMount}`,
      description: 'Latest 0.0.x canary on main',
    },
    {
      id: 'next',
      label: 'Next',
      version: overrides?.next ?? 'next',
      mountPath: nextMount,
      href: `${origin}${nextMount}`,
      description: 'Upcoming 0.1.0 preview',
    },
  ];
}

function compareCore(a: [number, number, number], b: [number, number, number]): number {
  return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
}

/**
 * Derive the latest stable, canary, and next versions from git tag names.
 *
 * Prerelease trains (`canary` and `next`) ignore historical tags whose core semver is
 * less than or equal to the latest stable core (for example, `v0.0.1-beta.11` once
 * `v0.0.11` is released).
 */
export function resolveChannelFromTags(
  tags: readonly string[],
  fallbackReleaseVersion: string,
): ResolvedChannelTags {
  let bestStable: { tag: string; core: [number, number, number] } | undefined;

  for (const tag of tags) {
    const trimmed = tag.trim();
    const stableMatch = STABLE_TAG_RE.exec(trimmed);
    if (!stableMatch) continue;
    const core: [number, number, number] = [
      Number(stableMatch[1]),
      Number(stableMatch[2]),
      Number(stableMatch[3]),
    ];
    if (!bestStable || compareCore(core, bestStable.core) > 0) {
      bestStable = { tag: trimmed, core };
    }
  }

  let bestCanary: { tag: string; core: [number, number, number]; num: number } | undefined;
  let bestNext:
    | {
      tag: string;
      core: [number, number, number];
      stage: number;
      num: number;
      canary: number;
    }
    | undefined;

  for (const tag of tags) {
    const trimmed = tag.trim();

    const canaryMatch = CANARY_TAG_RE.exec(trimmed);
    if (canaryMatch) {
      const core: [number, number, number] = [
        Number(canaryMatch[1]),
        Number(canaryMatch[2]),
        Number(canaryMatch[3]),
      ];
      if (bestStable && compareCore(core, bestStable.core) <= 0) continue;
      const num = Number(canaryMatch[4]);
      if (
        !bestCanary ||
        compareCore(core, bestCanary.core) > 0 ||
        (compareCore(core, bestCanary.core) === 0 && num > bestCanary.num)
      ) {
        bestCanary = { tag: trimmed, core, num };
      }
      continue;
    }

    const nextMatch = NEXT_TAG_RE.exec(trimmed) ?? PREVIEW_NEXT_TAG_RE.exec(trimmed);
    if (nextMatch) {
      const core: [number, number, number] = [
        Number(nextMatch[1]),
        Number(nextMatch[2]),
        Number(nextMatch[3]),
      ];
      if (bestStable && compareCore(core, bestStable.core) <= 0) continue;
      const stage = NEXT_STAGE_RANK[nextMatch[4]] ?? 0;
      const num = Number(nextMatch[5]);
      const canary = nextMatch[6] ? Number(nextMatch[6]) : 0;
      if (
        !bestNext ||
        compareCore(core, bestNext.core) > 0 ||
        (compareCore(core, bestNext.core) === 0 && (
          stage > bestNext.stage ||
          (stage === bestNext.stage && (
            num > bestNext.num ||
            (num === bestNext.num && canary > bestNext.canary)
          ))
        ))
      ) {
        bestNext = { tag: trimmed, core, stage, num, canary };
      }
    }
  }

  return {
    stableTag: bestStable?.tag,
    stableVersion: bestStable ? bestStable.tag : `v${fallbackReleaseVersion}`,
    canaryTag: bestCanary?.tag,
    canaryVersion: bestCanary ? bestCanary.tag : 'main',
    nextTag: bestNext?.tag,
    nextVersion: bestNext ? bestNext.tag : 'next',
  };
}

/**
 * Version of the CLI that a channel's commands install, taken from the channel's release tag.
 *
 * Branch labels such as `main` name no release, so they keep the version of the CLI package.
 */
export function channelCliVersion(label: string, packageVersion: string): string {
  const tag = label.trim();
  return [STABLE_TAG_RE, CANARY_TAG_RE, NEXT_TAG_RE, PREVIEW_NEXT_TAG_RE].some((re) => re.test(tag))
    ? tag.replace(/^(?:v|preview-)/, '')
    : packageVersion;
}

/** Build the serialized `/versions.json` manifest consumed by the docs shell. */
export function buildVersionsManifest(
  siteOrigin: string,
  rootPath: string,
  versions: { readonly stable: string; readonly canary: string; readonly next?: string },
): DocsVersionsManifest {
  const all = buildDefaultChannels(siteOrigin, rootPath, versions.stable.replace(/^v/, ''), {
    stable: versions.stable,
    canary: versions.canary,
    ...(versions.next !== undefined ? { next: versions.next } : {}),
  });
  return {
    schemaVersion: 1,
    channels: versions.next !== undefined ? all : all.filter((entry) => entry.id !== 'next'),
  };
}

/** Rewrite a current pathname from one docs channel mount to another, preserving the page path. */
export function rewriteChannelHref(
  currentPathname: string,
  currentMountPath: string,
  targetMountPath: string,
): string | undefined {
  const from = normalizeMountPath(currentMountPath);
  const to = normalizeMountPath(targetMountPath);
  if (!currentPathname.startsWith(from)) return undefined;
  const suffix = currentPathname.slice(from.length).replace(/^\/+/, '');
  return suffix ? `${to}${suffix}` : to;
}
