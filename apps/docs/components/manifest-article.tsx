import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { DOCS_ICONS } from './icons.ts';
import { beforeSections, isWide, sectionsOf } from './page.ts';

/** Opens the list of sections on a phone. It stands between the introduction and the first section. */
const SECTIONS_ROW = renderToString(
  <IconProvider iconSet={DOCS_ICONS}>
    <button type='button' class='docs-inpage' data-open-sections data-pagefind-ignore=''>
      On this page
      <Icon name='chevron-down' size={18} />
    </button>
  </IconProvider>,
);

/** An article as Lume compiled it. */
export const Article = (
  { page, lane, html = page.articleHtml }: { page: ManifestPage; lane: string; html?: string },
): VNode => (
  <article
    class='ns-prose'
    data-pagefind-body={page.indexingPolicy === 'index' ? '' : undefined}
    data-pagefind-filter={'lane:' + lane}
    // deno-lint-ignore react-no-danger -- repository content compiled by Lume
    dangerouslySetInnerHTML={{ __html: html }}
  />
);

/** An article, and the way to the page before and after it. */
export function ManifestArticle(
  { baseUrl, page, lane }: { baseUrl: string; page: ManifestPage; lane: string },
): VNode {
  const url = (to: string) => resolveDocsUrl(baseUrl, to, { currentLogicalPage: page.logicalUrl });
  const { prev, next } = page;
  const html = isWide(page) || !sectionsOf(page).length
    ? page.articleHtml
    : beforeSections(page.articleHtml, SECTIONS_ROW);
  return (
    <>
      <Article page={page} lane={lane} html={html} />
      {(prev || next) && (
        <nav aria-label='Pagination' class='docs-pager'>
          {prev && (
            <a rel='prev' href={url(prev.href)}>
              <Icon name='arrow-left' size={20} />
              <small>Previous</small>
              {prev.label}
            </a>
          )}
          {next && (
            <a rel='next' href={url(next.href)}>
              <Icon name='arrow-right' size={20} />
              <small>Next</small>
              {next.label}
            </a>
          )}
        </nav>
      )}
    </>
  );
}
