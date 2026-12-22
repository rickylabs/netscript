import { fromFileUrl, join } from '@std/path';
import cliPackage from '../../../packages/cli/deno.json' with { type: 'json' };
import {
  buildDefaultChannels,
  type DocsChannelId,
  normalizeMountPath,
  parseDocsChannel,
  resolveDocsSiteBaseUrl,
} from '../../../tools/docs-site/channels.ts';
import { readDocsVersions } from '../../../tools/docs-site/resolve-versions.ts';
import { readToolVersions } from '../content/tokens.ts';
import type { SiteChannel } from '../site.ts';

export const REPO_ROOT: string = fromFileUrl(new URL('../../..', import.meta.url));
const PREVIEW_URL = 'https://rickylabs.github.io/netscript/next/preview/';
const CANONICAL_ORIGIN = 'https://rickylabs.github.io';

/** Address of the built site. `DOCS_SITE_BASE_URL` replaces the address of the preview. */
export function siteAddress(): URL {
  return resolveDocsSiteBaseUrl(PREVIEW_URL, Deno.env.get('DOCS_SITE_BASE_URL'));
}

export async function siteOptions(): Promise<
  import('../content/site.ts').SiteOptions & {
    channel: DocsChannelId;
    channelLabel: string;
    versionsBase: string;
    channels: readonly SiteChannel[];
  }
> {
  const versionsFile = Deno.env.get('DOCS_VERSIONS_FILE');
  const versions = versionsFile ? readDocsVersions(versionsFile) : undefined;
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  const version = versions?.[channel] ?? cliPackage.version;
  const stableVersion = versions?.stable ?? cliPackage.version;
  const fallbackChannelLabel = channel === 'stable'
    ? `v${stableVersion}`
    : versions?.[channel]
    ? `v${versions[channel]}`
    : channel === 'canary'
    ? 'main'
    : 'next';
  const channelLabel = (Deno.env.get('DOCS_CHANNEL_LABEL') ?? '').trim() || fallbackChannelLabel;
  const versionsBase = normalizeMountPath(Deno.env.get('DOCS_ROOT_PATH'), '/netscript/');
  const channels: readonly SiteChannel[] = buildDefaultChannels(
    CANONICAL_ORIGIN,
    versionsBase,
    stableVersion,
    {
      ...(versions?.stable ? { stable: `v${versions.stable}` } : {}),
      ...(versions?.canary ? { canary: `v${versions.canary}` } : {}),
      ...(versions?.next ? { next: `v${versions.next}` } : {}),
      [channel]: channelLabel,
    },
  ).map(({ id, label, version: v, mountPath, href }) => ({
    id,
    label,
    version: v,
    mountPath,
    href,
  }));
  const toolchain = await Deno.readTextFile(join(REPO_ROOT, '.github', 'toolchain.env'));
  return {
    repoRoot: REPO_ROOT,
    channel,
    channelLabel,
    versionsBase,
    channels,
    baseUrl: siteAddress().href,
    preview: Deno.env.get('DOCS_PREVIEW') === '1',
    tokens: {
      version,
      'version.stable': stableVersion,
      ...readToolVersions(toolchain),
    },
  };
}
