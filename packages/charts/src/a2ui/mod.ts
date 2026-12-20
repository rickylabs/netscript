/**
 * Chart components for an A2UI surface.
 *
 * @example
 * ```ts
 * import { createChartsA2uiRegistry } from '@netscript/charts/a2ui';
 * import { createFreshUiA2uiRegistry } from '@netscript/fresh-ui/a2ui';
 *
 * const registry = createChartsA2uiRegistry(createFreshUiA2uiRegistry());
 * ```
 * @module
 */
export { CHARTS_A2UI_CATALOG, CHARTS_CATALOG_ID } from './catalog.ts';
export { CHARTS_CATALOG_COMPONENT_ENTRIES, createChartsA2uiRegistry } from './registry.ts';
