import type { ComponentCatalog } from '../../../tools/docs-site/fresh-ui/catalog.ts';
import type { Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import type { ReferenceResult } from '../reference/read-reference.ts';
import { generate } from '../../../tools/docs-site/fresh-ui/generate.ts';
import { componentPages } from '../reference/components.ts';
import { withReference } from '../reference/site.ts';
import { themeBuilder } from './fresh-ui.ts';
import { sourceAddress } from './options.ts';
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
  const site = await writeSite(withReference(input, generated, sourceUrl));
  return { site, reference, catalog, generated };
}
