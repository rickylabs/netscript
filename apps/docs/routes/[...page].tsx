import { HttpError } from '@netscript/fresh-runtime/errors';
import type { VNode } from 'preact';
import { PageContent } from '../components/layout.tsx';
import { findPage, site } from '../site.ts';

export default function DocsPage({ url }: { url: URL }): VNode {
  const page = findPage(url);
  if (!page) throw new HttpError(404);
  return <PageContent site={site} page={page} />;
}
