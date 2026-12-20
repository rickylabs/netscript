import type { ComponentCatalog } from '../../../tools/docs-site/fresh-ui/catalog.ts';
import { previewAssets } from '../../../tools/docs-site/fresh-ui/assets.ts';
import { builderPage } from '../../../tools/docs-site/fresh-ui/builder-page.ts';
import { referencePages } from '../../../tools/docs-site/fresh-ui/render.ts';
import { releaseVersion } from '../_data.ts';
import { transform } from 'lume/deps/lightningcss.ts';
import { defaults } from 'lume/plugins/lightningcss.ts';

/** Generated references and browser assets share the registry's build-time catalog. */
export default async function* () {
  const output = new URL('../../../.llm/tmp/fresh-ui-docs/', import.meta.url);
  const catalog: ComponentCatalog = JSON.parse(
    await Deno.readTextFile(new URL('catalog.json', output)),
  );
  yield builderPage(catalog, { release: releaseVersion });
  yield* referencePages(catalog);
  yield* previewAssets(
    catalog,
    (filename, code) => transform({ filename, code, ...defaults.options }).code,
  );
}
