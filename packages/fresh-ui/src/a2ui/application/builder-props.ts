/**
 * Typed prop interfaces for colocated Fresh-UI A2UI macro builders (`freshUiComponents`).
 *
 * Every interface mirrors the exact contract property names and closed enum vocabularies
 * compiled from `packages/fresh-ui/contracts.json`.
 *
 * @module
 */

import type {
  A2uiAction,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
  A2uiDynamicValue,
} from '@netscript/ai/a2ui';
import type { A2uiChildInput, A2uiChildrenInput } from '@netscript/ai/a2ui/macros';

/** Common optional props accepted by every Fresh-UI A2UI component builder. */
export interface FreshUiBuilderBaseProps {
  /** Optional explicit UAX 31 component ID override when flattened into a surface. */
  readonly id?: string;
  /** Optional relative layout weight hint. */
  readonly weight?: number;
}

/** Props for `freshUiComponents.alert` (`Alert`, spec `B1`). */
export interface FreshUiAlertProps extends FreshUiBuilderBaseProps {
  /** Semantic tone variant. */
  readonly variant?: 'neutral' | 'info' | 'success' | 'warning' | 'destructive' | 'important';
  /** Surface emphasis level. */
  readonly emphasis?: 'subtle' | 'strong';
  /** Optional heading slot child. */
  readonly title?: A2uiChildInput;
  /** Optional description slot child. */
  readonly description?: A2uiChildInput;
  /** Optional leading icon slot child. */
  readonly icon?: A2uiChildInput;
  /** Optional trailing action slot child. */
  readonly action?: A2uiChildInput;
  /** Whether a dismiss control is shown. */
  readonly close?: A2uiDynamicBoolean;
  /** Accessible label for the close control. */
  readonly closeLabel?: A2uiDynamicString;
  /** Controlled open state. */
  readonly open?: A2uiDynamicBoolean;
  /** Uncontrolled initial open state. */
  readonly defaultOpen?: A2uiDynamicBoolean;
  /** Accessible tone prefix announced to assistive tech. */
  readonly toneLabel?: A2uiDynamicString;
  /** Child components rendered inside the alert body. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.avatar` (`Avatar`, spec `D1`). */
export interface FreshUiAvatarProps extends FreshUiBuilderBaseProps {
  /** Avatar size token. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** Content presentation mode. */
  readonly content?: 'image' | 'initials' | 'agent';
  /** Presence indicator status. */
  readonly status?: 'online' | 'away' | 'offline';
  /** Person or agent display name. */
  readonly name?: A2uiDynamicString;
  /** Image source URL. */
  readonly src?: A2uiDynamicString;
  /** Explicit initials fallback. */
  readonly initials?: A2uiDynamicString;
  /** Whether the avatar represents an AI agent. */
  readonly agent?: A2uiDynamicBoolean;
  /** Whether the presence indicator is displayed. */
  readonly presence?: A2uiDynamicBoolean;
}

/** Props for `freshUiComponents.badge` (`Badge`, spec `D2`). */
export interface FreshUiBadgeProps extends FreshUiBuilderBaseProps {
  /** Badge text content (bound to the `label` anatomy part). */
  readonly label?: A2uiDynamicString;
  /** Semantic color variant. */
  readonly variant?:
    | 'primary'
    | 'secondary'
    | 'success'
    | 'warning'
    | 'destructive'
    | 'info'
    | 'muted';
  /** Visual emphasis treatment. */
  readonly emphasis?: 'subtle' | 'strong' | 'outline' | 'dot';
  /** Whether a leading icon slot is active. */
  readonly iconStart?: A2uiDynamicBoolean;
  /** Whether a remove button is active. */
  readonly remove?: A2uiDynamicBoolean;
}

/** Props for `freshUiComponents.button` (`Button`, spec `A1`). */
export interface FreshUiButtonProps extends FreshUiBuilderBaseProps {
  /** Button label text. */
  readonly label?: A2uiDynamicString;
  /** Visual variant. */
  readonly variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
  /** Size scale. */
  readonly size?: 'xs' | 'sm' | 'md' | 'lg' | 'icon';
  /** Native button type or link mode. */
  readonly type?: 'button' | 'submit' | 'reset' | 'link';
  /** Link destination when `type="link"`. */
  readonly href?: A2uiDynamicString;
  /** Optional icon slot child. */
  readonly icon?: A2uiChildInput;
  /** Icon placement relative to label. */
  readonly iconPosition?: 'left' | 'right';
  /** Disabled flag. */
  readonly disabled?: A2uiDynamicBoolean;
  /** Loading spinner flag. */
  readonly loading?: A2uiDynamicBoolean;
  /** Optional child components inside the button. */
  readonly children?: A2uiChildrenInput;
  /** Declarative A2UI action dispatched when the button is activated. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.card` (`Card`, spec `D3`). */
export interface FreshUiCardProps extends FreshUiBuilderBaseProps {
  /** Card visual surface variant. */
  readonly variant?: 'default' | 'rule';
  /** Padding scale. */
  readonly size?: 'md' | 'sm';
  /** Visual selection/interaction state. */
  readonly state?: 'rest' | 'hover' | 'focus' | 'selected';
  /** Whether the card renders with interactive hover/focus chrome. */
  readonly interactive?: A2uiDynamicBoolean;
  /** Child components rendered inside the card. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.chart` (`Chart`, spec `D9`). */
export interface FreshUiChartProps extends FreshUiBuilderBaseProps {
  /** Chart geometry type. */
  readonly type?: 'area' | 'line';
  /** Chart data points array (or dynamic data-model binding). */
  readonly data: A2uiDynamicValue;
  /** Series configuration array (or dynamic data-model binding). */
  readonly series: A2uiDynamicValue;
  /** Chart heading. */
  readonly title: A2uiDynamicString;
  /** Chart subtitle or summary. */
  readonly description?: A2uiDynamicString;
  /** Accessible chart label. */
  readonly label?: A2uiDynamicString;
  /** Chart orientation. */
  readonly orientation?: 'horizontal' | 'vertical';
  /** Hover indicator style. */
  readonly indicator?: 'dot' | 'line' | 'dashed';
  /** BCP-47 locale for number/date formatting. */
  readonly locale?: A2uiDynamicString;
  /** Visual loading/empty state. */
  readonly state?: 'rest' | 'hover' | 'loading' | 'empty';
}

/** Props for `freshUiComponents.chartBlock` (`ChartBlock`, spec `D10`). */
export interface FreshUiChartBlockProps extends FreshUiBuilderBaseProps {
  /** Bar orientation variant. */
  readonly variant?: 'bar' | 'column';
  /** Semantic tone. */
  readonly tone?: 'primary' | 'success' | 'warning' | 'destructive' | 'secondary';
  /** Bar datum rows (or data-model binding). */
  readonly data?: A2uiDynamicValue;
  /** Block heading. */
  readonly title?: A2uiDynamicString;
  /** Subtitle text. */
  readonly sub?: A2uiDynamicString;
  /** Measurement unit suffix. */
  readonly unit?: A2uiDynamicString;
  /** Accessible label. */
  readonly label?: A2uiDynamicString;
}

/** Props for `freshUiComponents.citationChip` (`CitationChip`, spec `I11`). */
export interface FreshUiCitationChipProps extends FreshUiBuilderBaseProps {
  /** 1-based citation index. */
  readonly index?: A2uiDynamicNumber;
  /** Optional source href. */
  readonly href?: A2uiDynamicString;
  /** Active highlight state. */
  readonly active?: A2uiDynamicBoolean;
  /** Interaction state. */
  readonly state?: 'rest' | 'hover' | 'focus' | 'active';
  /** Declarative A2UI action dispatched on chip activation. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.codeBlock` (`CodeBlock`, spec `D8`). */
export interface FreshUiCodeBlockProps extends FreshUiBuilderBaseProps {
  /** Code text content (literal or data-model binding). */
  readonly code?: A2uiDynamicString;
  /** Highlight.js language identifier or alias (e.g. `ts`, `json`, `bash`). */
  readonly lang?: A2uiDynamicString;
  /** Optional filename shown in the code block header. */
  readonly filename?: A2uiDynamicString;
  /** Multi-tab code block entries (or binding). */
  readonly tabs?: A2uiDynamicValue;
  /** Diff/highlighted line descriptors (or binding). */
  readonly lines?: A2uiDynamicValue;
  /** Presentation variant. */
  readonly variant?:
    | 'single'
    | 'tabbed'
    | 'diff'
    | 'default'
    | 'destructive'
    | 'added'
    | 'removed'
    | 'highlighted';
  /** Semantic tone. */
  readonly tone?: 'default' | 'destructive';
  /** Size scale. */
  readonly size?: 'md' | 'sm';
  /** Show header bar. */
  readonly header?: A2uiDynamicBoolean;
  /** Show copy button. */
  readonly copy?: A2uiDynamicBoolean;
  /** Show line numbers. */
  readonly lineNumbers?: A2uiDynamicBoolean;
  /** Show footer region. */
  readonly footer?: A2uiDynamicBoolean;
  /** Footer slot child. */
  readonly footerContent?: A2uiChildInput;
  /** Declarative A2UI action dispatched on interaction. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.dataTable` (`DataTable`, spec `D5`). */
export interface FreshUiDataTableProps extends FreshUiBuilderBaseProps {
  /** Column descriptors array (or binding). */
  readonly columns?: A2uiDynamicValue;
  /** Row records array (or binding). */
  readonly rows?: A2uiDynamicValue;
  /** Selected row identifiers array (or binding). */
  readonly selectedIds?: A2uiDynamicValue;
  /** Visual table state. */
  readonly state?: 'default' | 'selection' | 'empty' | 'loading';
  /** Responsive layout breakpoint. */
  readonly breakpoint?: 'desktop' | 'mobile';
  /** Optional child components. */
  readonly children?: A2uiChildrenInput;
  /** Declarative A2UI action dispatched on row/selection interaction. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.detailLayout` (`DetailLayout`, spec `L4`). */
export interface FreshUiDetailLayoutProps extends FreshUiBuilderBaseProps {
  /** Responsive breakpoint mode. */
  readonly breakpoint?: 'desktop' | 'mobile';
  /** Main body children. */
  readonly children?: A2uiChildrenInput;
  /** Secondary aside slot child. */
  readonly aside?: A2uiChildInput;
}

/** Props for `freshUiComponents.donut` (`Donut`, spec `D11`). */
export interface FreshUiDonutProps extends FreshUiBuilderBaseProps {
  /** Segment bucket count. */
  readonly segments?: '2' | '3' | '4' | '5';
  /** Primary accent tone. */
  readonly tone?: 'primary' | 'success' | 'warning' | 'destructive' | 'secondary';
  /** Segment data array (or binding). */
  readonly data?: A2uiDynamicValue;
  /** Center total display label. */
  readonly total?: A2uiDynamicString;
  /** Accessible chart label. */
  readonly label?: A2uiDynamicString;
}

/** Props for `freshUiComponents.emptyState` (`EmptyState`, spec `B7`). */
export interface FreshUiEmptyStateProps extends FreshUiBuilderBaseProps {
  /** Optional illustration/icon media mode. */
  readonly media?: 'none' | 'icon' | 'image';
  /** Visual scale. */
  readonly size?: 'md' | 'sm';
  /** Heading child slot. */
  readonly heading?: A2uiChildInput;
  /** Show border frame. */
  readonly border?: A2uiDynamicBoolean;
  /** Body/action children. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.inlineNotice` (`InlineNotice`, spec `B2`). */
export interface FreshUiInlineNoticeProps extends FreshUiBuilderBaseProps {
  /** Semantic tone. */
  readonly variant?: 'neutral' | 'info' | 'success' | 'warning' | 'destructive';
  /** Child components inside the notice. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.item` (`Item`, spec `D6`). */
export interface FreshUiItemProps extends FreshUiBuilderBaseProps {
  /** Surface style variant. */
  readonly variant?: 'default' | 'outline' | 'muted';
  /** Density size. */
  readonly size?: 'default' | 'sm' | 'xs';
  /** Trailing chevron indicator. */
  readonly chevron?: A2uiDynamicBoolean;
  /** Leading media slot child. */
  readonly media?: A2uiChildInput;
  /** Title slot child. */
  readonly title: A2uiChildInput;
  /** Description slot child. */
  readonly description?: A2uiChildInput;
  /** Header slot child. */
  readonly header?: A2uiChildInput;
  /** Footer slot child. */
  readonly footer?: A2uiChildInput;
  /** Trailing actions child list. */
  readonly actions?: A2uiChildrenInput;
  /** Body children. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.pageHeader` (`PageHeader`, spec `L2`). */
export interface FreshUiPageHeaderProps extends FreshUiBuilderBaseProps {
  /** Layout variant. */
  readonly variant?: 'default' | 'with-tabs' | 'with-status';
  /** Heading child slot. */
  readonly title?: A2uiChildInput;
  /** Eyebrow child slot. */
  readonly eyebrow?: A2uiChildInput;
  /** Subtitle child slot. */
  readonly description?: A2uiChildInput;
  /** Breadcrumb child slot. */
  readonly breadcrumb?: A2uiChildInput;
  /** Status badge child slot. */
  readonly status?: A2uiChildInput;
  /** Action buttons child list. */
  readonly actions?: A2uiChildrenInput;
  /** Tabs child list. */
  readonly tabs?: A2uiChildrenInput;
  /** Badges child list. */
  readonly badges?: A2uiChildrenInput;
  /** Main children. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.panel` (`Panel`, spec `L6`). */
export interface FreshUiPanelProps extends FreshUiBuilderBaseProps {
  /** Elevation / background variant. */
  readonly variant?: 'default' | 'muted' | 'raised';
  /** Optional semantic tone token. */
  readonly tone?: A2uiDynamicString;
  /** Whether a footer divider section is shown. */
  readonly footer?: A2uiDynamicBoolean;
  /** Child components inside the panel. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.progress` (`Progress`, spec `B4`). */
export interface FreshUiProgressProps extends FreshUiBuilderBaseProps {
  /** Semantic color variant. */
  readonly variant?: 'primary' | 'secondary' | 'success' | 'warning' | 'destructive';
  /** Bar thickness scale. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** Visual state. */
  readonly state?: 'rest' | 'loading';
  /** Indeterminate progress mode. */
  readonly indeterminate?: A2uiDynamicBoolean;
  /** Maximum value. */
  readonly max?: A2uiDynamicNumber;
  /** Current numeric value. */
  readonly value?: A2uiDynamicNumber;
  /** Accessible progress label. */
  readonly label?: A2uiDynamicString;
}

/** Props for `freshUiComponents.prose` (`Prose`, spec `X1`). */
export interface FreshUiProseProps extends FreshUiBuilderBaseProps {
  /** Markdown/rich text content string (or binding). */
  readonly children: A2uiDynamicString;
  /** Whether prose is actively streaming. */
  readonly streaming?: A2uiDynamicBoolean;
  /** Highlighted citation index. */
  readonly activeCite?: A2uiDynamicNumber;
  /** Declarative A2UI action for citation/link interactions. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.sectionDivider` (`SectionDivider`, spec `L8`). */
export interface FreshUiSectionDividerProps extends FreshUiBuilderBaseProps {
  /** Label alignment. */
  readonly align?: 'start' | 'center';
  /** Divider label text. */
  readonly label?: A2uiDynamicString;
}

/** Props for `freshUiComponents.separator` (`Separator`, spec `L7`). */
export interface FreshUiSeparatorProps extends FreshUiBuilderBaseProps {
  /** Divider orientation. */
  readonly orientation?: 'horizontal' | 'vertical';
  /** Border contrast level. */
  readonly variant?: 'subtle' | 'default' | 'strong';
}

/** Props for `freshUiComponents.statsGrid` (`StatsGrid`, spec `L3`). */
export interface FreshUiStatsGridProps extends FreshUiBuilderBaseProps {
  /** Visual treatment. */
  readonly variant?: 'default' | 'hero';
  /** Trend delta direction. */
  readonly delta?: 'up' | 'down' | 'none';
  /** Grid column count. */
  readonly columns?: '2' | '3' | '4';
  /** Joined cell borders toggle. */
  readonly joined?: boolean;
  /** Stat label slot child. */
  readonly label?: A2uiChildInput;
  /** Stat value slot child. */
  readonly value?: A2uiChildInput;
  /** Stat detail slot child. */
  readonly detail?: A2uiChildInput;
  /** Optional badge slot child. */
  readonly badge?: A2uiChildInput;
  /** Child stat cells. */
  readonly children?: A2uiChildrenInput;
}

/** Props for `freshUiComponents.table` (`Table`, spec `D4`). */
export interface FreshUiTableProps extends FreshUiBuilderBaseProps {
  /** Column descriptors array (or binding). */
  readonly columns?: A2uiDynamicValue;
  /** Row records array (or binding). */
  readonly rows?: A2uiDynamicValue;
  /** Cell text alignment. */
  readonly align?: 'start' | 'center' | 'end';
  /** Sort indicator state. */
  readonly sort?: 'none' | 'asc' | 'desc';
  /** Visual cell typography variant. */
  readonly variant?: 'text' | 'strong' | 'num' | 'data' | 'muted';
  /** Zebra striping mode. */
  readonly zebra?: 'false' | 'true';
  /** Use row to keep columns. Both auto and stacked adapt to the table width. */
  readonly layout?: 'auto' | 'row' | 'stacked';
  /** Caption slot child. */
  readonly caption?: A2uiChildInput;
  /** Summary slot child. */
  readonly summary?: A2uiChildInput;
  /** Empty-state slot child. */
  readonly emptyState?: A2uiChildInput;
  /** Declarative A2UI action dispatched on interaction. */
  readonly action?: A2uiAction;
}

/** Props for `freshUiComponents.toolCallCard` (`ToolCallCard`, spec `I10`). */
export interface FreshUiToolCallCardProps extends FreshUiBuilderBaseProps {
  /** Execution lifecycle status. */
  readonly status?: 'running' | 'done' | 'error';
  /** Expanded disclosure state. */
  readonly open?: 'false' | 'true';
  /** Declarative A2UI action dispatched on disclosure interaction. */
  readonly action?: A2uiAction;
}
