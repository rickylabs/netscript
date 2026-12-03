/**
 * `@netscript/fresh-ui/a2ui` — Fresh-UI A2UI v1.0 catalog compiler, multi-catalog composition,
 * and colocated typed `freshUiComponents` macro builders.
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

export type {
  A2uiAction,
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiDataBinding,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiFunctionAction,
  A2uiFunctionAllowedCaller,
  A2uiFunctionCall,
  A2uiFunctionReturnType,
  A2uiFunctionSchema,
  A2uiTemplateChildList,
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
