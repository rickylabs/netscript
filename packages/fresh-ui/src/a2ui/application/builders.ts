/**
 * Colocated typed A2UI macro component builders for `@netscript/fresh-ui` (`freshUiComponents`).
 *
 * Every builder stamps `FRESH_UI_A2UI_CATALOG_ID` via `createComponentBuilder` from
 * `@netscript/ai/a2ui/macros` and mirrors the exact prop names and enum vocabularies compiled
 * from `packages/fresh-ui/contracts.json`.
 *
 * @module
 */

import { isValidUax31Identifier } from '@netscript/ai/a2ui';
import { type A2uiBuilderNode, createComponentBuilder } from '@netscript/ai/a2ui/macros';
import { FRESH_UI_A2UI_CATALOG_ID } from '../domain/types.ts';
import type {
  FreshUiAlertProps,
  FreshUiAvatarProps,
  FreshUiBadgeProps,
  FreshUiButtonProps,
  FreshUiCardProps,
  FreshUiChartBlockProps,
  FreshUiChartProps,
  FreshUiCitationChipProps,
  FreshUiCodeBlockProps,
  FreshUiDataTableProps,
  FreshUiDetailLayoutProps,
  FreshUiDonutProps,
  FreshUiEmptyStateProps,
  FreshUiInlineNoticeProps,
  FreshUiItemProps,
  FreshUiPageHeaderProps,
  FreshUiPanelProps,
  FreshUiProgressProps,
  FreshUiProseProps,
  FreshUiSectionDividerProps,
  FreshUiSeparatorProps,
  FreshUiStatsGridProps,
  FreshUiTableProps,
  FreshUiToolCallCardProps,
} from './builder-props.ts';

export type {
  FreshUiAlertProps,
  FreshUiAvatarProps,
  FreshUiBadgeProps,
  FreshUiBuilderBaseProps,
  FreshUiButtonProps,
  FreshUiCardProps,
  FreshUiChartBlockProps,
  FreshUiChartProps,
  FreshUiCitationChipProps,
  FreshUiCodeBlockProps,
  FreshUiDataTableProps,
  FreshUiDetailLayoutProps,
  FreshUiDonutProps,
  FreshUiEmptyStateProps,
  FreshUiInlineNoticeProps,
  FreshUiItemProps,
  FreshUiPageHeaderProps,
  FreshUiPanelProps,
  FreshUiProgressProps,
  FreshUiProseProps,
  FreshUiSectionDividerProps,
  FreshUiSeparatorProps,
  FreshUiStatsGridProps,
  FreshUiTableProps,
  FreshUiToolCallCardProps,
} from './builder-props.ts';

/** Typed namespace of colocated Fresh-UI A2UI v1.0 macro component builders. */
export interface FreshUiComponentsNamespace {
  /** Build a Fresh-UI `Alert` (`B1`) component node. */
  readonly alert: (props: FreshUiAlertProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Avatar` (`D1`) component node. */
  readonly avatar: (props: FreshUiAvatarProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Badge` (`D2`) component node. */
  readonly badge: (props: FreshUiBadgeProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Button` (`A1`) component node. */
  readonly button: (props: FreshUiButtonProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Card` (`D3`) component node. */
  readonly card: (props: FreshUiCardProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Chart` (`D9`) component node. */
  readonly chart: (props: FreshUiChartProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `ChartBlock` (`D10`) component node. */
  readonly chartBlock: (props: FreshUiChartBlockProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `CitationChip` (`I11`) component node. */
  readonly citationChip: (props: FreshUiCitationChipProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `CodeBlock` (`D8`) component node. */
  readonly codeBlock: (props: FreshUiCodeBlockProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `DataTable` (`D5`) component node. */
  readonly dataTable: (props: FreshUiDataTableProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `DetailLayout` (`L4`) component node. */
  readonly detailLayout: (props: FreshUiDetailLayoutProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Donut` (`D11`) component node. */
  readonly donut: (props: FreshUiDonutProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `EmptyState` (`B7`) component node. */
  readonly emptyState: (props: FreshUiEmptyStateProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `InlineNotice` (`B2`) component node. */
  readonly inlineNotice: (props: FreshUiInlineNoticeProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Item` (`D6`) component node. */
  readonly item: (props: FreshUiItemProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `PageHeader` (`L2`) component node. */
  readonly pageHeader: (props: FreshUiPageHeaderProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Panel` (`L6`) component node. */
  readonly panel: (props: FreshUiPanelProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Progress` (`B4`) component node. */
  readonly progress: (props: FreshUiProgressProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Prose` (`X1`) component node. */
  readonly prose: (props: FreshUiProseProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `SectionDivider` (`L8`) component node. */
  readonly sectionDivider: (props: FreshUiSectionDividerProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Separator` (`L7`) component node. */
  readonly separator: (props: FreshUiSeparatorProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `StatsGrid` (`L3`) component node. */
  readonly statsGrid: (props: FreshUiStatsGridProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `Table` (`D4`) component node. */
  readonly table: (props: FreshUiTableProps) => A2uiBuilderNode;
  /** Build a Fresh-UI `ToolCallCard` (`I10`) component node. */
  readonly toolCallCard: (props: FreshUiToolCallCardProps) => A2uiBuilderNode;
}

function buildFreshUiComponent<TProps extends object>(
  component: string,
  catalogId: string = FRESH_UI_A2UI_CATALOG_ID,
): (props: TProps & { readonly id?: string }) => A2uiBuilderNode {
  const builder = createComponentBuilder<Readonly<Record<string, unknown>>>(catalogId, component);
  return (props: TProps & { readonly id?: string }): A2uiBuilderNode => builder({ ...props });
}

const FORBIDDEN_COMPONENT_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Create a catalog-stamped A2UI macro builder for any component in the Fresh-UI catalog
 * (including app-owned contracts merged via `compileFreshUiA2uiCatalog(..., { appContracts })`).
 */
export function createFreshUiComponentBuilder<
  TProps extends object = Readonly<Record<string, unknown>>,
>(
  component: string,
  catalogId: string = FRESH_UI_A2UI_CATALOG_ID,
): (props: TProps & { readonly id?: string }) => A2uiBuilderNode {
  if (!isValidUax31Identifier(component) || FORBIDDEN_COMPONENT_NAMES.has(component)) {
    throw new Error(
      `Fresh-UI A2UI component name "${component}" must be a valid non-prototype UAX #31 identifier.`,
    );
  }
  return buildFreshUiComponent<TProps>(component, catalogId);
}

/**
 * Colocated typed A2UI macro builders for `@netscript/fresh-ui` components.
 *
 * Every builder emits an `A2uiBuilderNode` stamped with {@link FRESH_UI_A2UI_CATALOG_ID}
 * that validates cleanly against `compileFreshUiA2uiCatalog(componentContracts)`.
 */
export const freshUiComponents: FreshUiComponentsNamespace = Object.freeze({
  alert: buildFreshUiComponent<FreshUiAlertProps>('Alert'),
  avatar: buildFreshUiComponent<FreshUiAvatarProps>('Avatar'),
  badge: buildFreshUiComponent<FreshUiBadgeProps>('Badge'),
  button: buildFreshUiComponent<FreshUiButtonProps>('Button'),
  card: buildFreshUiComponent<FreshUiCardProps>('Card'),
  chart: buildFreshUiComponent<FreshUiChartProps>('Chart'),
  chartBlock: buildFreshUiComponent<FreshUiChartBlockProps>('ChartBlock'),
  citationChip: buildFreshUiComponent<FreshUiCitationChipProps>('CitationChip'),
  codeBlock: buildFreshUiComponent<FreshUiCodeBlockProps>('CodeBlock'),
  dataTable: buildFreshUiComponent<FreshUiDataTableProps>('DataTable'),
  detailLayout: buildFreshUiComponent<FreshUiDetailLayoutProps>('DetailLayout'),
  donut: buildFreshUiComponent<FreshUiDonutProps>('Donut'),
  emptyState: buildFreshUiComponent<FreshUiEmptyStateProps>('EmptyState'),
  inlineNotice: buildFreshUiComponent<FreshUiInlineNoticeProps>('InlineNotice'),
  item: buildFreshUiComponent<FreshUiItemProps>('Item'),
  pageHeader: buildFreshUiComponent<FreshUiPageHeaderProps>('PageHeader'),
  panel: buildFreshUiComponent<FreshUiPanelProps>('Panel'),
  progress: buildFreshUiComponent<FreshUiProgressProps>('Progress'),
  prose: buildFreshUiComponent<FreshUiProseProps>('Prose'),
  sectionDivider: buildFreshUiComponent<FreshUiSectionDividerProps>('SectionDivider'),
  separator: buildFreshUiComponent<FreshUiSeparatorProps>('Separator'),
  statsGrid: buildFreshUiComponent<FreshUiStatsGridProps>('StatsGrid'),
  table: buildFreshUiComponent<FreshUiTableProps>('Table'),
  toolCallCard: buildFreshUiComponent<FreshUiToolCallCardProps>('ToolCallCard'),
});
