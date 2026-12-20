import type { VNode } from 'preact';
import { PageContent, PageList } from '../components/layout.tsx';
import { findPage, site } from '../site.ts';

export default function Home({ url }: { url: URL }): VNode {
  const page = findPage(url);
  return page ? <PageContent site={site} page={page} /> : <PageList site={site} />;
}
