/**
 * Decides which catalogs a run may use.
 *
 * @module
 */

import type { A2uiCatalogDefinition, A2uiRendererCapabilities } from '../../domain/types.ts';

/**
 * Returns the catalogs of the application that the renderer supports, in their given order.
 *
 * The definitions always come from the application. An inline catalog of the renderer is ignored, so
 * a client cannot add a component or a function.
 *
 * @example Offer two catalogs to a renderer that knows one
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { negotiateA2uiCatalogs } from '@netscript/ai/a2ui/agent';
 *
 * const charts = { catalogId: 'https://example.com/charts', components: {} };
 * negotiateA2uiCatalogs(
 *   { '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] } },
 *   [charts, BASIC_CATALOG_DEFINITION],
 * ).length; // 1
 * ```
 */
export function negotiateA2uiCatalogs(
  capabilities: A2uiRendererCapabilities | undefined,
  catalogs: readonly A2uiCatalogDefinition[],
): readonly A2uiCatalogDefinition[] {
  const supported = new Set(capabilities?.['1.0']?.supportedCatalogIds ?? []);
  return catalogs.filter(({ catalogId }) => supported.has(catalogId));
}
