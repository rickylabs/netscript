/**
 * `@netscript/fresh-ui/a2ui` — Fresh-UI A2UI v1.0 catalog compiler, multi-catalog composition,
 * colocated typed `freshUiComponents` macro builders, catalog-qualified component registry, Preact +
 * `@preact/signals` `<A2uiSurface>` renderer, and browser `mountA2uiInMcpApp` helper.
 *
 * @module
 */

import { componentContracts } from '../../contracts.ts';
import {
  compileFreshUiA2uiCatalog,
  composeA2uiCatalogs,
  contractNameToA2uiName,
} from './domain/catalog-compiler.ts';
import {
  type A2uiCatalogLike,
  type CompileFreshUiA2uiCatalogOptions,
  FRESH_UI_A2UI_CATALOG_ID,
  type FreshUiA2uiCatalog,
  type FreshUiA2uiComponentSchema,
  type FreshUiLockFilterInput,
} from './domain/types.ts';

/** Precompiled default A2UI v1.0 catalog covering all 87 shipped Fresh-UI contracts. */
export const FRESH_UI_A2UI_CATALOG: FreshUiA2uiCatalog = compileFreshUiA2uiCatalog(
  componentContracts,
);

export { A2UI_PROTOCOL_VERSION } from '@netscript/ai/a2ui';
export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiCatalogDefinition,
  A2uiCheckRule,
  A2uiChildList,
  A2uiComponentNode,
  A2uiComponentSchema,
  A2uiDataBinding,
  A2uiDataScope,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiExtensions,
  A2uiFunctionAction,
  A2uiFunctionAllowedCaller,
  A2uiFunctionCall,
  A2uiFunctionError,
  A2uiFunctionEvalContext,
  A2uiFunctionResponse,
  A2uiFunctionReturnType,
  A2uiFunctionSchema,
  A2uiGenericErrorPayload,
  A2uiProcessResult,
  A2uiStructuredErrorPayload,
  A2uiSurfaceState,
  A2uiSurfaceStore,
  A2uiSurfaceStoreListener,
  A2uiTemplateChildList,
  ActionMessage,
  AgentFunctionResponseMessage,
  AgentToRendererMessage,
  CallAgentFunctionMessage,
  CallRendererFunctionMessage,
  CreateSurfaceMessage,
  DeleteSurfaceMessage,
  ErrorMessage,
  LinkPolicyDecision,
  LinkPolicyEvaluationInput,
  LinkProvenanceSource,
  LinkRejectionReason,
  OriginCheckedLinkPolicy,
  RendererFunctionResponseMessage,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
} from '@netscript/ai/a2ui';
export type {
  A2uiBuilderNode,
  A2uiChildInput,
  A2uiChildrenInput,
  BUILDER_NODE_BRAND,
} from '@netscript/ai/a2ui/macros';
export type {
  ComponentContract,
  ComponentContractCatalog,
  ContractAttribute,
  ContractKey,
  ContractPart,
  ContractProp,
  ContractSlot,
  ContractValue,
} from '../contracts/component-contract.ts';

export {
  type A2uiCatalogLike,
  compileFreshUiA2uiCatalog,
  type CompileFreshUiA2uiCatalogOptions,
  composeA2uiCatalogs,
  contractNameToA2uiName,
  FRESH_UI_A2UI_CATALOG_ID,
  type FreshUiA2uiCatalog,
  type FreshUiA2uiComponentSchema,
  type FreshUiLockFilterInput,
};

export {
  createFreshUiComponentBuilder,
  type FreshUiAlertProps,
  type FreshUiAvatarProps,
  type FreshUiBadgeProps,
  type FreshUiBuilderBaseProps,
  type FreshUiButtonProps,
  type FreshUiCardProps,
  type FreshUiChartBlockProps,
  type FreshUiChartProps,
  type FreshUiCitationChipProps,
  type FreshUiCodeBlockProps,
  freshUiComponents,
  type FreshUiComponentsNamespace,
  type FreshUiDataTableProps,
  type FreshUiDetailLayoutProps,
  type FreshUiDonutProps,
  type FreshUiEmptyStateProps,
  type FreshUiInlineNoticeProps,
  type FreshUiItemProps,
  type FreshUiPageHeaderProps,
  type FreshUiPanelProps,
  type FreshUiProgressProps,
  type FreshUiProseProps,
  type FreshUiSectionDividerProps,
  type FreshUiSeparatorProps,
  type FreshUiStatsGridProps,
  type FreshUiTableProps,
  type FreshUiToolCallCardProps,
} from './application/builders.ts';

export {
  A2UI_DEFAULT_MAX_DEPTH,
  A2UI_DEFAULT_MAX_NODES,
  type A2uiActionDispatchContext,
  type A2uiCheckEvaluation,
  type A2uiComponentRegistry,
  type A2uiComponentRegistryEntry,
  type A2uiComponentRenderer,
  type A2uiFallbackRenderer,
  type A2uiReadonlySignal,
  type A2uiRenderChild,
  type A2uiRenderChildren,
  type A2uiRenderContext,
  type A2uiRenderNode,
  type A2uiSurfaceFallbackReason,
  type A2uiSurfaceProps,
} from './domain/registry-types.ts';

export {
  type A2uiSurfaceSignalBridge,
  createA2uiSurfaceSignalBridge,
} from './domain/signal-bridge.ts';

export { createA2uiComponentRegistry } from './application/registry.ts';
export { BASIC_CATALOG_COMPONENT_ENTRIES } from './presentation/basic-components.tsx';
export {
  createFreshUiA2uiRegistry,
  type CreateFreshUiA2uiRegistryOptions,
  FRESH_UI_CATALOG_COMPONENT_ENTRIES,
} from './presentation/fresh-ui-components.tsx';
export { A2uiSurface } from './presentation/A2uiSurface.tsx';
export {
  type McpAppGuestClient,
  mountA2uiInMcpApp,
  type MountA2uiInMcpAppOptions,
  type MountedA2uiMcpApp,
} from './application/mount-a2ui-in-mcp-app.ts';
