import type { ManifestPage } from '../../tools/docs-site/manifest/contract.ts';
import { aliases } from './content/links.ts';
import type { Page } from './content/page.ts';
import type { Site } from './content/site.ts';

/** The result of the content passes. `tasks/` writes the file before it starts the server. */
export const site: Site = JSON.parse(await Deno.readTextFile(siteFile()));

/** Find the page of a request. */
export function findPage(url: URL): Page | undefined {
  const base = new URL(site.baseUrl).pathname;
  const requested = url.pathname.slice(base.length).replace(/\/$/, '');
  const key = aliases.get(requested) ?? requested;
  return site.pages.find((page) => page.key === key);
}

function siteFile(): string {
  const path = Deno.env.get('DOCS_SITE_FILE');
  if (!path) {
    throw new Error(
      'DOCS_SITE_FILE is not set. Start the app with "deno task dev", which writes the file.',
    );
  }
  return path;
}

/** Look up the exact compiler route before applying any preview aliases. */
export function findManifestPage(url: URL): ManifestPage | undefined {
  const base = new URL(site.baseUrl).pathname;
  if (!url.pathname.startsWith(base)) return;
  const path = '/' + url.pathname.slice(base.length);
  return site.manifest?.pages.find((p) => p.logicalUrl === path);
}
