import { fromFileUrl, join } from '@std/path';
import cliPackage from '../../../packages/cli/deno.json' with { type: 'json' };
import { parseDocsChannel, resolveDocsSiteBaseUrl } from '../../../tools/docs-site/channels.ts';
import { readDocsVersions } from '../../../tools/docs-site/resolve-versions.ts';
import { GENERATED_KEYS } from '../content/links.ts';
import type { SiteOptions } from '../content/site.ts';
import { readToolVersions } from '../content/tokens.ts';

export const REPO_ROOT: string = fromFileUrl(new URL('../../..', import.meta.url));
const TEST_PAGES = 'apps/docs/tests/fixtures';
const PREVIEW_URL = 'https://rickylabs.github.io/netscript/next/preview/';

/** Address of the built site. `DOCS_SITE_BASE_URL` replaces the address of the preview. */
export function siteAddress(): URL {
  return resolveDocsSiteBaseUrl(PREVIEW_URL, Deno.env.get('DOCS_SITE_BASE_URL'));
}

/** Address of the source files of this copy of the docs, up to their path in the repository. */
export function sourceAddress(version: string): string {
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  const refs = { stable: `v${version}`, canary: 'main', next: 'next' };
  return `https://github.com/rickylabs/netscript/blob/${refs[channel]}/`;
}

/**
 * Options of a build from the environment.
 *
 * `DOCS_VERSIONS_FILE` holds the published versions of one assembly. Without it, the tokens get
 * the version of the CLI package in this checkout. `DOCS_PREVIEW=1` adds the banner, the replaced
 * pages and `noindex`. `DOCS_TEST_PAGES=1` adds the pages of the browser tests.
 */
export async function siteOptions(): Promise<SiteOptions> {
  const versionsFile = Deno.env.get('DOCS_VERSIONS_FILE');
  const versions = versionsFile ? readDocsVersions(versionsFile) : undefined;
  const channel = parseDocsChannel(Deno.env.get('DOCS_CHANNEL') || 'next');
  const toolchain = await Deno.readTextFile(join(REPO_ROOT, '.github', 'toolchain.env'));
  return {
    repoRoot: REPO_ROOT,
    channel,
    generatedKeys: GENERATED_KEYS,
    baseUrl: siteAddress().href,
    preview: Deno.env.get('DOCS_PREVIEW') === '1',
    ...(Deno.env.get('DOCS_TEST_PAGES') === '1' ? { testPages: TEST_PAGES } : {}),
    tokens: {
      version: versions?.[channel] ?? cliPackage.version,
      'version.stable': versions?.stable ?? cliPackage.version,
      ...readToolVersions(toolchain),
    },
  };
}
