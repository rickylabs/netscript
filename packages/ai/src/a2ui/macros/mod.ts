/**
 * @module @netscript/ai/a2ui/macros
 *
 * Design-system-agnostic **A2UI TypeScript Macro Engine** for NetScript (RFC 0014):
 *
 * - {@link defineA2uiMacro} with any `StandardSchemaV1` parameter validator (Zod 4, Valibot, or
 *   {@link macroParamsObject}) plus explicit reactive markers (`a2uiDynamicString`,
 *   `a2uiDynamicNumber`, `a2uiDynamicBoolean`, `a2uiActionParam`, `a2uiChildParam`,
 *   `a2uiChildListParam`).
 * - {@link basicComponents} builders for all 18 Basic Catalog v1.0 components plus
 *   {@link createComponentBuilder} for downstream design systems.
 * - {@link createA2uiMacroExpander} enforcing principal/tenant authorization, transactional
 *   `ctx.setData` staging/rollback (`visibility: 'host-only'` default), `sendDataModel: false`
 *   locking, `action.context` host-only leak prevention, secret guards, recursion bounds, and
 *   structural-abort vs `passthrough` error semantics.
 *
 * @example Define an authorized macro with host-only data isolation
 * ```ts
 * import {
 *   basicComponents,
 *   createA2uiMacroExpander,
 *   dataPath,
 *   defineA2uiMacro,
 *   macroParamsObject,
 * } from '@netscript/ai/a2ui/macros';
 *
 * const StatusCard = defineA2uiMacro({
 *   name: 'StatusCard',
 *   params: macroParamsObject({
 *     serviceId: {
 *       '~standard': {
 *         version: 1,
 *         vendor: 'example',
 *         validate: (v) => (typeof v === 'string' ? { value: v } : { issues: [{ message: 'string' }] }),
 *       },
 *     },
 *   }),
 *   authorize: (_args, ctx) => ctx.principal.roles?.includes('viewer') ?? false,
 *   expand: ({ serviceId }, ctx) => {
 *     ctx.setData(`/status/${serviceId}`, { label: 'Healthy' }); // defaults to 'host-only'
 *     return basicComponents.card({
 *       child: basicComponents.text({ text: dataPath(`/status/${serviceId}/label`) }),
 *     });
 *   },
 * });
 *
 * const expander = createA2uiMacroExpander({ macros: [StatusCard] });
 * expander.transformCatalogs().length; // 2 (Base + Macro Sidecar)
 * ```
 */

export {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  a2uiActionParam,
  a2uiChildListParam,
  a2uiChildParam,
  type A2uiDataVisibility,
  a2uiDynamicBoolean,
  a2uiDynamicNumber,
  a2uiDynamicString,
  A2uiMacroAuthzError,
  type A2uiMacroContext,
  A2uiMacroDomainError,
  A2uiMacroError,
  type A2uiMacroPrincipal,
  type A2uiMacroSafeDiagnostic,
  type A2uiMacroSession,
  A2uiMacroStructuralError,
  type A2uiMacroTenant,
  A2uiMacroValidationError,
  type A2uiReactiveParamKind,
  type A2uiReactiveParamSchema,
  A2uiRecursionError,
  type A2uiSetDataOptions,
  type A2uiVisibilityManifest,
  isReactiveParamSchema,
  REACTIVE_PARAM_BRAND,
} from './domain/types.ts';
export {
  type A2uiBuilderNode,
  type A2uiChildInput,
  type A2uiChildrenInput,
  BUILDER_NODE_BRAND,
  createComponentBuilder,
  dataPath,
  eventAction,
  flattenBuilderTree,
  isA2uiBuilderNode,
  templateList,
} from './domain/builders.ts';
export {
  type A2uiLayoutAlign,
  type A2uiLayoutJustify,
  type BasicCatalogBuilders,
  basicComponents,
} from './domain/basic-builders.ts';
export {
  assertActionContextExcludesHostOnly,
  computeVisibilityManifest,
  filterDataModelForBoundary,
  formatSafeDiagnosticForModel,
  normalizeVisibilityPointer,
  pointersOverlap,
} from './domain/visibility.ts';
export type { LocalFunctionCatalogIndex } from './domain/visibility-scan.ts';
export {
  type A2uiMacroDefinition,
  type A2uiMacroParamMap,
  type A2uiMacroParamsInput,
  defineA2uiMacro,
  type DefineA2uiMacroConfig,
  type InferMacroParamMap,
  macroParamsObject,
} from './application/define-macro.ts';
export {
  type A2uiKnownSurfaceMetadata,
  type A2uiMacroErrorPolicy,
  type A2uiMacroExpandContext,
  type A2uiMacroExpander,
  type A2uiMacroExpanderOptions,
  type A2uiMacroExpansionResult,
  createA2uiMacroExpander,
} from './application/expander.ts';
