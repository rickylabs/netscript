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
