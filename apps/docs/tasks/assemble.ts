import { buildExplorer, compactIndex } from '../content/explorer-graph.ts';
import type { ComponentCatalog } from '../../../tools/docs-site/fresh-ui/catalog.ts';
import type { Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import type { ReferenceResult } from '../reference/read-reference.ts';
import { generate } from '../../../tools/docs-site/fresh-ui/generate.ts';
import { componentPages } from '../reference/components.ts';
import { withReference } from '../reference/site.ts';
import { themeBuilder } from './fresh-ui.ts';
import { REPO_ROOT, sourceAddress } from './options.ts';
import { assertUses, generatedPages, readRecords } from './agent-files.ts';
import { readWrittenSite, writeSite } from './app.ts';

/** Serve the same generated destinations in development and in the static build. */
export async function assembleSite(): Promise<{
  site: Site;
  reference: ReferenceResult;
  catalog: ComponentCatalog;
  generated: readonly Page[];
}> {
  const [reference, catalog] = await Promise.all([readRecords(), generate()]);
  const written = await readWrittenSite();
  assertUses(written.pages, reference);
  const sourceUrl = sourceAddress(written.version);
  const generated = [
    ...generatedPages(written, reference),
    ...componentPages(catalog, written.baseUrl, sourceUrl),
  ];
  const input = { ...written, pages: [...written.pages, themeBuilder(catalog, written)] };
  const assembled = withReference(input, generated, sourceUrl);
  const { graph, guidance, entities } = await buildExplorer(
    REPO_ROOT,
    assembled,
    reference,
    sourceUrl,
    Deno.env.get('DOCS_CHANNEL') || 'next',
  );
  const directory = new URL('../static/explore/', import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL('graph-index.json', directory),
    JSON.stringify(compactIndex(entities)),
  );
  await Deno.writeTextFile(new URL('guidance.json', directory), JSON.stringify(guidance));
  const site = await writeSite({
    ...assembled,
    pages: assembled.pages.map((p) => p.key === 'explore' ? { ...p, graph } : p),
  });
  return { site, reference, catalog, generated };
}
