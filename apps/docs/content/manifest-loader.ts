import { dirname, join } from '@std/path';
import type { DocsSiteManifest, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { highlightTypeScript } from './code/ts-highlight.ts';

export const SLICE = [
  '/web-layer/builders/',
  '/web-layer/partials/',
  '/quickstart/',
  '/design-system/components/button/',
  '/tutorials/chat/03-chat-ui/',
  '/create/',
  '/design-system/token-contract/',
  '/web-layer/fresh-ui/',
  '/',
] as const;

export interface ManifestSlice {
  navigation: DocsSiteManifest['navigation'];
  pages: ManifestPage[];
}

/** The compiler validates the entire graph. Bind this build to the same mount and release. */
export async function loadManifest(
  file: string,
  baseUrl: string,
  version: string,
): Promise<{ manifest: DocsSiteManifest; root: string; slice: ManifestSlice }> {
  const manifest: DocsSiteManifest = JSON.parse(await Deno.readTextFile(file));
  if (
    manifest.schemaVersion !== 1 || manifest.baseUrl !== baseUrl ||
    manifest.releaseVersion !== version ||
    !/^lume-[\da-f]+$/.test(manifest.outputDirectory)
  ) {
    throw new Error('The docs manifest must match the active mount, schema and release.');
  }
  // Only relative output paths can cross the build boundary into the capture directory.
  const paths = [
    ...manifest.pages.map((p) => p.logicalUrl.slice(1, -1) || 'index.html'),
    ...manifest.assets.map((a) => a.outputRelativePath),
    ...[manifest.agentFiles.index, manifest.agentFiles.full, ...manifest.agentFiles.twins].map(
      (path) => path.slice(1),
    ),
  ];
  for (const path of paths) {
    if (/[\\:]/.test(path) || path.split('/').some((s) => !s || s === '.' || s === '..')) {
      throw new Error('Invalid manifest output path ' + path);
    }
  }
  const pages = SLICE.map((logicalUrl) => {
    const found = manifest.pages.filter((p) => p.logicalUrl === logicalUrl);
    if (found.length !== 1 || !found[0].articleHtml || !found[0].markdownTwin) {
      throw new Error('Missing or duplicate article ' + logicalUrl);
    }
    const page = found[0];
    for (const target of page.referencedAssets) {
      assertInMount(resolveDocsUrl(baseUrl, target), baseUrl);
    }
    return { ...page, articleHtml: enhanceCode(page.articleHtml) };
  });
  return {
    manifest,
    root: join(dirname(file), manifest.outputDirectory),
    slice: { navigation: manifest.navigation, pages },
  };
}

/** Only replace highlight.js spans inside TS fences. Preserve the frame, tabs and exact source. */
export function enhanceCode(html: string): string {
  return html.replace(
    /(<pre\b[^>]*><code class="language-(tsx|ts|typescript)\b[^"]*">)([\s\S]*?)(<\/code><\/pre>)/g,
    (all, open: string, language: string, body: string, close: string) => {
      const text = body.replace(/<\/?span(?: class="[^"]*")?>/g, '');
      if (text.includes('<')) return all;
      const source = text
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&#x27;', "'")
        .replaceAll('&apos;', "'")
        .replaceAll('&amp;', '&');
      const lines = highlightTypeScript(source, language === 'tsx', false);
      const code = lines.map((line) =>
        line.map(([token, kind]) => {
          const escaped = token.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll(
            '>',
            '&gt;',
          );
          return kind ? `<span class="code-${kind}">${escaped}</span>` : escaped;
        }).join('')
      ).join('\n');
      return open + code + close;
    },
  );
}
