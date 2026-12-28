/** Addresses on the landing page. A link to a page or a section that does not exist stops the build. */
import { HUB_PATH } from '../content/hub-model.ts';
import { site } from '../site.ts';
import { APP_ROUTES } from '../../../tools/docs-site/app-routes.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

export const REPOSITORY = 'https://github.com/rickylabs/netscript';
export const FIRST_GUIDE = '/quickstart/';

/** The sections of each page. The pages of the app are not in the manifest, so only `check:links` reads theirs. */
const pages = new Map<string, ReadonlySet<string> | undefined>([
  ...site.pages.map(({ logicalUrl, headings }) =>
    [logicalUrl, new Set(headings.map(({ id }) => id))] as const
  ),
  ...[HUB_PATH, ...APP_ROUTES].map((path) => [path, undefined] as const),
]);

/** The address of a page or a section of the documentation, such as `/reference/sdk/#sub-path-exports`. */
export function pageUrl(path: string): string {
  if (!/^\/(?!\/)/.test(path) || path.endsWith('#')) {
    throw new Error(`"${path}" is no address of the documentation.`);
  }
  const { pathname: page, hash } = new URL(path, 'https://docs');
  const section = decodeURIComponent(hash.slice(1));
  if (!pages.has(page)) throw new Error(`The landing page links to ${page}, which does not exist.`);
  const sections = pages.get(page);
  if (section && sections && !sections.has(section)) {
    throw new Error(
      `The landing page links to ${path}, and ${page} has no section #${section}. ` +
        `Give the heading its old id with {#${section}}, or change the link.`,
    );
  }
  return resolveDocsUrl(site.baseUrl, path);
}

/** The address of a file that the build puts next to the pages. */
export function assetUrl(path: string): string {
  return resolveDocsUrl(site.baseUrl, `/${path}`);
}
