import { dirname, join } from '@std/path';
import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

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
