import { ManifestArticle } from '../components/manifest-article.tsx';
import { HttpError } from '@netscript/fresh-runtime/errors';
import type { VNode } from 'preact';
import { PageContent } from '../components/layout.tsx';
import { findManifestPage, findPage, site } from '../site.ts';

export default function DocsPage({ url }: { url: URL }): VNode {
  const article = findManifestPage(url);
  if (article && site.manifest) {
    return (
      <ManifestArticle
        baseUrl={site.baseUrl}
        page={article}
        navigation={site.manifest.navigation}
      />
    );
  }
  const page = findPage(url);
  if (page?.builder) {
    // deno-lint-ignore react-no-danger -- trusted registry markup from builderPage
    return <div class='docs-builder' dangerouslySetInnerHTML={{ __html: page.builder }} />;
  }
  if (!page) throw new HttpError(404);
  return <PageContent site={site} page={page} />;
}
