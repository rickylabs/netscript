import { ManifestArticle } from '../components/manifest-article.tsx';
import { HttpError } from '@netscript/fresh-runtime/errors';
import type { VNode } from 'preact';
import { findManifestPage, logicalPage, site } from '../site.ts';
import SystemExplorer from '../islands/SystemExplorer.tsx';

export default function DocsPage({ url }: { url: URL }): VNode {
  if (logicalPage(url) === '/explore/') {
    return (
      <section data-pagefind-body='' data-pagefind-filter='lane:Concepts'>
        <h1>System Explorer</h1>
        <SystemExplorer graph={site.graph} />
      </section>
    );
  }
  const page = findManifestPage(url);
  if (!page) throw new HttpError(404);
  return (
    <ManifestArticle
      baseUrl={site.baseUrl}
      page={page}
      lane={site.navigation.navLanes.find((l) => l.id === page.lane)!.label}
    />
  );
}
