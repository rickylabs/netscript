/** Addresses on the landing page. A link to a page that does not exist stops the build. */
import { site } from '../site.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

export const REPOSITORY = 'https://github.com/rickylabs/netscript';
export const FIRST_GUIDE = '/quickstart/';

const pages = new Set([...site.pages.map(({ logicalUrl }) => logicalUrl), '/benchmarks/']);

/** The address of a page of the documentation, such as `/reference/sdk/`. */
export function pageUrl(path: string): string {
  const page = path.replace(/[?#].*$/, '');
  if (!pages.has(page)) throw new Error(`The landing page links to ${page}, which does not exist.`);
  return resolveDocsUrl(site.baseUrl, path);
}

/** The address of a file that the build puts next to the pages. */
export function assetUrl(path: string): string {
  return resolveDocsUrl(site.baseUrl, `/${path}`);
}
