/**
 * Preact component bindings for the **Fresh-UI A2UI v1.0 Catalog**
 * (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`) and
 * {@link createFreshUiA2uiRegistry}.
 *
 * Provides semantic Fresh-UI renderers for all primary catalog components (`Alert`, `Avatar`,
 * `Badge`, `Button`, `Card`, `Chart`, `ChartBlock`, `CitationChip`, `CodeBlock`, `DataTable`,
 * `DetailLayout`, `Donut`, `EmptyState`, `InlineNotice`, `Item`, `PageHeader`, `Panel`,
 * `Progress`, `Prose`, `SectionDivider`, `Separator`, `StatsGrid`, `Table`, `ToolCallCard`)
 * plus deterministic contract-driven rendering for all remaining shipped Fresh-UI contracts.
 *
 * @module
 */

import { type ComponentChildren, h, type JSX } from 'preact';
import { componentContracts } from '../../../contracts.ts';
import { compileFreshUiA2uiCatalog } from '../domain/catalog-compiler.ts';
import {
  type A2uiComponentRegistry,
  type A2uiComponentRegistryEntry,
  type A2uiComponentRenderer,
  type A2uiRenderContext,
  asA2uiChildList,
} from '../domain/registry-types.ts';
import { FRESH_UI_A2UI_CATALOG_ID, type FreshUiA2uiComponentSchema } from '../domain/types.ts';
import { createA2uiComponentRegistry } from '../application/registry.ts';
import { BASIC_CATALOG_COMPONENT_ENTRIES } from './basic-components.tsx';
import {
  renderFreshChart,
  renderFreshStatsGrid,
  renderFreshTable,
} from './fresh-ui-data-components.tsx';
import {
  asA2uiAction,
  extractAccessibilityProps,
  readNumberValue,
  readTextValue,
  sanitizeMediaUrl,
} from './render-helpers.ts';

function readStringProp(
  props: Readonly<Record<string, unknown>>,
  key: string,
  ctx: A2uiRenderContext,
): string {
  return readTextValue(ctx.readDynamicValue(props[key]));
}

function renderOptionalSlot(value: unknown, ctx: A2uiRenderContext): ComponentChildren {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const state = ctx.getSurfaceState();
    if (state?.components.has(value)) {
      return ctx.renderChild(value);
    }
    return value;
  }
  const childList = asA2uiChildList(value);
  if (childList) return ctx.renderChildList(childList);
  const resolved = ctx.readDynamicValue(value);
  return readTextValue(resolved) || null;
}

const renderFreshAlert: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' ? props.variant : 'info';
  const emphasis = typeof props.emphasis === 'string' ? props.emphasis : 'subtle';
  const toneLabel = readStringProp(props, 'toneLabel', ctx);
  const title = readStringProp(props, 'title', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      role: variant === 'danger' ? 'alert' : 'status',
      class: 'ns-alert',
      'data-a2ui-component': 'Alert',
      'data-variant': variant,
      'data-emphasis': emphasis,
      ...aria,
    },
    toneLabel ? h('span', { class: 'ns-alert__tone' }, toneLabel) : null,
    title ? h('p', { class: 'ns-alert__title' }, title) : null,
    props.children !== undefined
      ? h('div', { class: 'ns-alert__body' }, ctx.renderChildList(props.children))
      : null,
    props.action !== undefined
      ? h('div', { class: 'ns-alert__action' }, renderOptionalSlot(props.action, ctx))
      : null,
  );
};

const renderFreshAvatar: A2uiComponentRenderer = (props, ctx) => {
  const name = readStringProp(props, 'name', ctx);
  const src = sanitizeMediaUrl(ctx.readDynamicValue(props.src), ctx.linkPolicy);
  const size = typeof props.size === 'string' ? props.size : 'md';
  const aria = extractAccessibilityProps(ctx);
  const initials = name
    .split(/\s+/)
    .filter((p) => p.length > 0)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';
  return h(
    'span',
    {
      class: 'ns-avatar',
      'data-a2ui-component': 'Avatar',
      'data-size': size,
      ...aria,
    },
    src
      ? h('img', {
        src,
        alt: name,
        class: 'ns-avatar__img',
        loading: 'lazy',
        referrerpolicy: 'no-referrer',
      })
      : h('span', { class: 'ns-avatar__fallback' }, initials),
  );
};

const renderFreshBadge: A2uiComponentRenderer = (props, ctx) => {
  const label = readStringProp(props, 'label', ctx);
  const variant = typeof props.variant === 'string' ? props.variant : 'neutral';
  const emphasis = typeof props.emphasis === 'string' ? props.emphasis : 'subtle';
  const aria = extractAccessibilityProps(ctx);
  return h(
    'span',
    {
      class: 'ns-badge',
      'data-a2ui-component': 'Badge',
      'data-variant': variant,
      'data-emphasis': emphasis,
      ...aria,
    },
    label,
  );
};

const renderFreshButton: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' ? props.variant : 'primary';
  const size = typeof props.size === 'string' ? props.size : 'md';
  const disabled = Boolean(ctx.readDynamicValue(props.disabled));
  const action = asA2uiAction(props.action);
  const aria = extractAccessibilityProps(ctx);
  const label = readStringProp(props, 'label', ctx);
  return h(
    'button',
    {
      type: 'button',
      class: 'ns-button',
      'data-a2ui-component': 'Button',
      'data-variant': variant,
      'data-size': size,
      disabled,
      onClick: (event: Event) => {
        if (!disabled && action) void ctx.dispatchAction(action, event);
      },
      ...aria,
    },
    props.children !== undefined ? ctx.renderChildList(props.children) : label,
  );
};

const renderFreshCard: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' ? props.variant : 'default';
  const aria = extractAccessibilityProps(ctx);
  return h(
    'article',
    {
      class: 'ns-card',
      'data-a2ui-component': ctx.node.component,
      'data-variant': variant,
      ...aria,
    },
    props.header !== undefined
      ? h('div', { class: 'ns-card__header' }, renderOptionalSlot(props.header, ctx))
      : null,
    h('div', { class: 'ns-card__body' }, renderOptionalSlot(props.children, ctx)),
    props.footer !== undefined
      ? h('div', { class: 'ns-card__footer' }, renderOptionalSlot(props.footer, ctx))
      : null,
  );
};

const renderFreshCitationChip: A2uiComponentRenderer = (props, ctx) => {
  const title = readStringProp(props, 'title', ctx);
  const label = readStringProp(props, 'label', ctx) || title;
  const action = asA2uiAction(props.action);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'button',
    {
      type: 'button',
      class: 'ns-citation-chip',
      'data-a2ui-component': 'CitationChip',
      onClick: (event: Event) => {
        if (action) void ctx.dispatchAction(action, event);
      },
      ...aria,
    },
    label,
  );
};

const renderFreshCodeBlock: A2uiComponentRenderer = (props, ctx) => {
  const code = readStringProp(props, 'code', ctx);
  const lang = typeof props.lang === 'string' ? props.lang : undefined;
  const filename = readStringProp(props, 'filename', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-code-block',
      'data-a2ui-component': 'CodeBlock',
      'data-lang': lang,
      ...aria,
    },
    filename ? h('div', { class: 'ns-code-block__header' }, filename) : null,
    h(
      'pre',
      { class: 'ns-code-block__pre' },
      h('code', { class: lang ? `language-${lang}` : undefined }, code),
    ),
  );
};

const renderFreshProgress: A2uiComponentRenderer = (props, ctx) => {
  const value = readNumberValue(ctx.readDynamicValue(props.value), 0);
  const max = Math.max(1, readNumberValue(ctx.readDynamicValue(props.max), 100));
  const label = readStringProp(props, 'label', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    { class: 'ns-progress', 'data-a2ui-component': 'Progress', ...aria },
    label ? h('span', { class: 'ns-progress__label' }, label) : null,
    h('progress', { class: 'ns-progress__bar', value, max }),
  );
};

const renderFreshEmptyState: A2uiComponentRenderer = (props, ctx) => {
  const title = readStringProp(props, 'title', ctx);
  const description = readStringProp(props, 'description', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    { class: 'ns-empty-state', 'data-a2ui-component': 'EmptyState', ...aria },
    title ? h('h3', { class: 'ns-empty-state__title' }, title) : null,
    description ? h('p', { class: 'ns-empty-state__description' }, description) : null,
    props.action !== undefined ? renderOptionalSlot(props.action, ctx) : null,
  );
};

const renderFreshPageHeader: A2uiComponentRenderer = (props, ctx) => {
  const title = readStringProp(props, 'title', ctx);
  const subtitle = readStringProp(props, 'subtitle', ctx) ||
    readStringProp(props, 'description', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'header',
    { class: 'ns-page-header', 'data-a2ui-component': 'PageHeader', ...aria },
    title ? h('h1', { class: 'ns-page-header__title' }, title) : null,
    subtitle ? h('p', { class: 'ns-page-header__subtitle' }, subtitle) : null,
    props.children !== undefined ? ctx.renderChildList(props.children) : null,
  );
};

const renderFreshProse: A2uiComponentRenderer = (props, ctx) => {
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    { class: 'ns-prose', 'data-a2ui-component': 'Prose', ...aria },
    renderOptionalSlot(props.children ?? props.content, ctx),
  );
};

const renderFreshSeparator: A2uiComponentRenderer = (props, ctx) => {
  const label = readStringProp(props, 'label', ctx);
  const aria = extractAccessibilityProps(ctx);
  return label
    ? h('div', {
      role: 'separator',
      class: 'ns-section-divider',
      'data-a2ui-component': ctx.node.component,
      ...aria,
    }, label)
    : h('hr', {
      role: 'separator',
      class: 'ns-separator',
      'data-a2ui-component': ctx.node.component,
      ...aria,
    });
};

const renderFreshToolCallCard: A2uiComponentRenderer = (props, ctx) => {
  const name = readStringProp(props, 'name', ctx) || readStringProp(props, 'toolName', ctx);
  const status = typeof props.status === 'string' ? props.status : 'complete';
  const summary = readStringProp(props, 'summary', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'article',
    {
      class: 'ns-tool-call-card',
      'data-a2ui-component': 'ToolCallCard',
      'data-status': status,
      ...aria,
    },
    h(
      'div',
      { class: 'ns-tool-call-card__header' },
      h('strong', null, name || 'Tool'),
      h('span', null, status),
    ),
    summary ? h('p', { class: 'ns-tool-call-card__summary' }, summary) : null,
    props.children !== undefined ? ctx.renderChildList(props.children) : null,
  );
};

function createContractFallbackRenderer(schema: FreshUiA2uiComponentSchema): A2uiComponentRenderer {
  const cssBase = `ns-${schema.contractName}`;
  return (props, ctx): JSX.Element => {
    const aria = extractAccessibilityProps(ctx);
    const dataAttrs: Record<string, unknown> = {
      class: cssBase,
      'data-a2ui-component': schema.name,
      'data-contract': schema.contractName,
    };
    if (typeof props.variant === 'string') dataAttrs['data-variant'] = props.variant;
    if (typeof props.emphasis === 'string') dataAttrs['data-emphasis'] = props.emphasis;
    if (typeof props.size === 'string') dataAttrs['data-size'] = props.size;

    const title = readStringProp(props, 'title', ctx) || readStringProp(props, 'label', ctx);
    const description = readStringProp(props, 'description', ctx);
    const action = asA2uiAction(props.action);
    return h(
      'div',
      {
        ...dataAttrs,
        ...(action
          ? {
            role: 'button',
            tabIndex: 0,
            onClick: (event: Event) => {
              void ctx.dispatchAction(action, event);
            },
          }
          : {}),
        ...aria,
      },
      title ? h('span', { class: `${cssBase}__title` }, title) : null,
      description ? h('p', { class: `${cssBase}__description` }, description) : null,
      props.child !== undefined ? ctx.renderChild(props.child) : null,
      props.children !== undefined ? ctx.renderChildList(props.children) : null,
    );
  };
}

const BESPOKE_FRESH_UI_RENDERERS: Readonly<Record<string, A2uiComponentRenderer>> = Object.freeze({
  Alert: renderFreshAlert,
  Avatar: renderFreshAvatar,
  Badge: renderFreshBadge,
  Button: renderFreshButton,
  Card: renderFreshCard,
  Chart: renderFreshChart,
  ChartBlock: renderFreshChart,
  CitationChip: renderFreshCitationChip,
  CodeBlock: renderFreshCodeBlock,
  DataTable: renderFreshTable,
  DetailLayout: renderFreshCard,
  Donut: renderFreshChart,
  EmptyState: renderFreshEmptyState,
  InlineNotice: renderFreshAlert,
  Item: renderFreshCard,
  PageHeader: renderFreshPageHeader,
  Panel: renderFreshCard,
  Progress: renderFreshProgress,
  Prose: renderFreshProse,
  SectionDivider: renderFreshSeparator,
  Separator: renderFreshSeparator,
  StatsGrid: renderFreshStatsGrid,
  Table: renderFreshTable,
  ToolCallCard: renderFreshToolCallCard,
});

function buildFreshUiComponentEntries(): readonly A2uiComponentRegistryEntry[] {
  const compiled = compileFreshUiA2uiCatalog(componentContracts);
  const entries: A2uiComponentRegistryEntry[] = [];
  for (const [name, schema] of Object.entries(compiled.components)) {
    const renderer = Object.hasOwn(BESPOKE_FRESH_UI_RENDERERS, name)
      ? BESPOKE_FRESH_UI_RENDERERS[name]!
      : createContractFallbackRenderer(schema);
    entries.push({ catalogId: FRESH_UI_A2UI_CATALOG_ID, componentName: name, renderer });
  }
  return Object.freeze(entries);
}

/** Pre-built registry entries covering all 87 shipped Fresh-UI Catalog components. */
export const FRESH_UI_CATALOG_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] =
  buildFreshUiComponentEntries();

/** Options for {@link createFreshUiA2uiRegistry}. */
export interface CreateFreshUiA2uiRegistryOptions {
  /** Additional or overriding `(catalogId, componentName)` component renderers (including `McpApp`). */
  readonly extraEntries?: readonly A2uiComponentRegistryEntry[];
}

/**
 * Create the default multi-catalog {@link A2uiComponentRegistry} pre-populated with all 18
 * **Basic Catalog v1.0** renderers and all 87 shipped **Fresh-UI Catalog** renderers.
 *
 * Pass `extraEntries` (for example from `createMcpAppComponent(...)` in `@netscript/fresh-ui/mcp-apps`)
 * to register additional catalogs or app-owned domain components.
 *
 * @param options Optional extra component entries.
 * @returns Immutable multi-catalog component registry.
 */
export function createFreshUiA2uiRegistry(
  options: CreateFreshUiA2uiRegistryOptions = {},
): A2uiComponentRegistry {
  const base = createA2uiComponentRegistry([
    ...BASIC_CATALOG_COMPONENT_ENTRIES,
    ...FRESH_UI_CATALOG_COMPONENT_ENTRIES,
  ]);
  return options.extraEntries && options.extraEntries.length > 0
    ? base.extend(options.extraEntries)
    : base;
}
