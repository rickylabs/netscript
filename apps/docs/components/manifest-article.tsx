import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

export const Article = ({ page, lane }: { page: ManifestPage; lane: string }): VNode => (
  <article
    class='ns-prose'
    data-pagefind-body={page.indexingPolicy === 'index' ? '' : undefined}
    data-pagefind-filter={'lane:' + lane}
    // deno-lint-ignore react-no-danger -- repository content compiled by Lume
    dangerouslySetInnerHTML={{ __html: page.articleHtml }}
  />
);

export function ManifestArticle(
  { baseUrl, page, lane }: { baseUrl: string; page: ManifestPage; lane: string },
): VNode {
  const url = (to: string) => resolveDocsUrl(baseUrl, to, { currentLogicalPage: page.logicalUrl });
  const headings = page.headings.filter((h) => h.id && h.level > 1);
  const toc = (
    <nav aria-label='On this page' class='docs-section-links'>
      {headings.map((h) => <a key={h.id} data-level={h.level} href={url('#' + h.id)}>{h.text}</a>)}
    </nav>
  );
  const markdown = page.markdownTwin && (
    <a class='docs-twin' href={url('/' + page.markdownTwin.outputRelativePath)}>View as Markdown</a>
  );
  return (
    <>
      {page.breadcrumbs.length > 0 && (
        <nav class='docs-breadcrumb' aria-label='Breadcrumb'>
          {page.breadcrumbs.map(({ href, label }, i) => (
            <span key={i}>{i > 0 && ' / '}{href ? <a href={url(href)}>{label}</a> : label}</span>
          ))}
        </nav>
      )}
      <div class='manifest-reader'>
        {headings.length > 0 && (
          <div class='docs-mobile-toc'>
            <details
              class='docs-toc-disclosure'
              data-ns-disclosure='sheet'
              data-side='bottom'
              data-close-label='Close'
            >
              <summary class='docs-toc-trigger'>
                <span class='docs-toc-trigger__label'>On this page</span>
                <Icon name='chevron-down' size={15} class='docs-toc-trigger__chevron' />
              </summary>
              <div class='ns-sheet__body'>
                <div class='docs-toc-sheet'>{toc}{markdown}</div>
              </div>
            </details>
          </div>
        )}
        <Article page={page} lane={lane} />
        <aside aria-label='Article links'>
          {headings.length > 0 && (
            <>
              <strong>On this page</strong>
              {toc}
            </>
          )}
          {markdown}
        </aside>
      </div>
      {(page.prev || page.next) && (
        <nav aria-label='Pagination' class='ns-nextprev'>
          {page.prev && <a rel='prev' href={url(page.prev.href)}>← {page.prev.label}</a>}
          {page.next && <a rel='next' href={url(page.next.href)}>{page.next.label} →</a>}
        </nav>
      )}
    </>
  );
}
