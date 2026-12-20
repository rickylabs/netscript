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
// Keep the public types referenced by the catalog and renderer signatures visible to deno doc.
export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiCatalogDefinition,
  A2uiCheckEvaluation,
  A2uiCheckRule,
  A2uiComponentNode,
  A2uiComponentRegistry,
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
  A2uiComponentSchema,
  A2uiDataBinding,
  A2uiDataScope,
  A2uiDynamicBoolean,
  A2uiDynamicString,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiFunctionAction,
  A2uiFunctionAllowedCaller,
  A2uiFunctionCall,
  A2uiFunctionReturnType,
  A2uiFunctionSchema,
  A2uiReadonlySignal,
  A2uiRenderChild,
  A2uiRenderChildren,
  A2uiRenderContext,
  A2uiRenderNode,
  A2uiSurfaceState,
  LinkPolicyDecision,
  LinkPolicyEvaluationInput,
  LinkProvenanceSource,
  LinkRejectionReason,
  OriginCheckedLinkPolicy,
} from '@netscript/fresh-ui/a2ui';
