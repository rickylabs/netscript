import { Hub } from '../components/hub.tsx';
import { Article, ManifestArticle } from '../components/manifest-article.tsx';
import { HttpError } from '@netscript/fresh-runtime/errors';
import type { VNode } from 'preact';
import { findManifestPage, logicalPage, site } from '../site.ts';
import { HUB_PATH } from '../content/hub-model.ts';
import SystemExplorer from '../islands/SystemExplorer.tsx';

export default function DocsPage({ url }: { url: URL }): VNode {
  if (logicalPage(url) === '/explore/') {
    return (
      <section data-pagefind-body='' data-pagefind-filter='lane:Concepts'>
        <h1>System Explorer</h1>
        <p class='docs-lead'>
          What each NetScript package is built on, and what is built on it. Choose a package to see
          its place.
        </p>
        <SystemExplorer graph={site.graph} />
      </section>
    );
  }
  if (logicalPage(url) === HUB_PATH) return <Hub />;
  const page = findManifestPage(url);
  if (!page) throw new HttpError(404);
  const lane = site.navigation.navLanes.find((l) => l.id === page.lane)!.label;
  // The theme builder draws its whole window itself.
  if (page.logicalUrl === '/create/') return <Article page={page} lane={lane} />;
  return <ManifestArticle baseUrl={site.baseUrl} page={page} lane={lane} />;
}
