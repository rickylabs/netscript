import type { Reference } from '../reference/types.ts';
import { dirname, join } from '@std/path';
import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import { highlightTypeScript } from './code/ts-highlight.ts';

/** The compiler validates the entire graph. Bind this build to the same mount and release. */
export async function loadManifest(
  file: string,
  baseUrl: string,
  version: string,
): Promise<{ manifest: DocsSiteManifest; root: string }> {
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
  for (const page of manifest.pages) {
    if (page.pageKind === 'redirect') continue;
    for (const target of page.referencedAssets) {
      assertInMount(resolveDocsUrl(baseUrl, target), baseUrl);
    }

    // The catalog shares a stylesheet with the builder. The article layout owns the iframe here.
    if (page.logicalUrl.startsWith('/design-system/components/')) {
      page.articleHtml = page.articleHtml.replace(
        '<link rel="stylesheet" href="' + resolveDocsUrl(baseUrl, '/assets/fresh-ui/docs.css') +
          '">',
        '',
      );
    }
  }
  return { manifest, root: join(dirname(file), manifest.outputDirectory) };
}

/** Only replace highlight.js spans inside TS fences. Preserve the frame, tabs and exact source. */
export function enhanceCode(html: string, reference?: Reference): string {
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
      // Link imported bindings to the actual overloads exported by the installed package.
      const types = new Map<string, string>();
      for (
        const [, bindings, specifier] of source.matchAll(
          /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](@netscript\/[^'"]+)['"]/g,
        )
      ) {
        const mod = reference?.modules.find((item) => item.specifier === specifier);
        if (!mod) continue;
        for (const binding of bindings.split(',')) {
          const [name, alias = name] = binding.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
          const symbol = mod.names.find((item) => item.name === name);
          const signature = symbol?.forms[0]?.signature;
          if (signature) types.set(alias, signature);
        }
      }
      const lines = highlightTypeScript(source, language === 'tsx', false);
      const code = lines.map((line) =>
        line.map(([token, kind]) => {
          const escaped = token.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll(
            '>',
            '&gt;',
          );
          const type = types.get(token);
          if (type) {
            const safe = type.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll(
              '<',
              '&lt;',
            ).replaceAll('>', '&gt;');
            return `<span tabindex="0" data-type-card="${safe}" class="code-${
              kind || 'type'
            }">${escaped}</span>`;
          }
          return kind ? `<span class="code-${kind}">${escaped}</span>` : escaped;
        }).join('')
      ).join('\n');
      return open + code + close;
    },
  );
}
