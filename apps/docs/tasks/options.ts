import { fromFileUrl, join } from '@std/path';
import cliPackage from '../../../packages/cli/deno.json' with { type: 'json' };
import { parseDocsChannel, resolveDocsSiteBaseUrl } from '../../../tools/docs-site/channels.ts';
import { readDocsVersions } from '../../../tools/docs-site/resolve-versions.ts';
import { readToolVersions } from '../content/tokens.ts';

export const REPO_ROOT: string = fromFileUrl(new URL('../../..', import.meta.url));
const PREVIEW_URL = 'https://rickylabs.github.io/netscript/next/preview/';

/** Address of the built site. `DOCS_SITE_BASE_URL` replaces the address of the preview. */
export function siteAddress(): URL {
  return resolveDocsSiteBaseUrl(PREVIEW_URL, Deno.env.get('DOCS_SITE_BASE_URL'));
}

export async function siteOptions(): Promise<
  import('../content/site.ts').SiteOptions & { channel: 'next' | 'stable' | 'canary' }
> {
  const versionsFile = Deno.env.get('DOCS_VERSIONS_FILE');
  const versions = versionsFile ? readDocsVersions(versionsFile) : undefined;
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  const toolchain = await Deno.readTextFile(join(REPO_ROOT, '.github', 'toolchain.env'));
  return {
    repoRoot: REPO_ROOT,
    channel,
    baseUrl: siteAddress().href,
    preview: Deno.env.get('DOCS_PREVIEW') === '1',
    tokens: {
      version: versions?.[channel] ?? cliPackage.version,
      'version.stable': versions?.stable ?? cliPackage.version,
      ...readToolVersions(toolchain),
    },
  };
}
