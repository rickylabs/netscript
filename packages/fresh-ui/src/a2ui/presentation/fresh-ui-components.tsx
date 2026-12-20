/**
 * Preact component bindings for the Fresh-UI A2UI v1.0 Catalog and
 * {@link createFreshUiA2uiRegistry}.
 *
 * @module
 */

import { type ComponentChildren, h, type JSX } from 'preact';
import { componentContracts } from '../../../contracts.ts';
import { Icon, type IconName } from '../../presentation/primitives.tsx';
import { resolveStatusTone } from '../../presentation/status-tones.ts';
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
  dp,
  extractAccessibilityProps,
  readNumberValue,
  readTextValue,
  renderStatusBadge,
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
    if (state?.components.has(value)) return ctx.renderChild(value);
    return value;
  }
  const childList = asA2uiChildList(value);
  if (childList) return ctx.renderChildList(childList);
  const resolved = ctx.readDynamicValue(value);
  if (typeof resolved === 'string' && ctx.getSurfaceState()?.components.has(resolved)) {
    return ctx.renderChild(resolved);
  }
  return readTextValue(resolved) || null;
}

const sp = (scope: string, part: string, extra?: Record<string, unknown>, cls?: string) => ({
  class: cls ?? `ns-${scope}__${part}`,
  ...dp(scope, part, extra),
});

const ALERT_VARIANTS: Readonly<
  Record<string, 'info' | 'success' | 'warning' | 'destructive' | 'neutral' | 'important'>
> = {
  danger: 'destructive',
  destructive: 'destructive',
  error: 'destructive',
  success: 'success',
  warning: 'warning',
  neutral: 'neutral',
  important: 'important',
};
const ALERT_ICONS: Readonly<Record<string, IconName>> = {
  success: 'circle-check',
  warning: 'alert-triangle',
  destructive: 'circle-alert',
};
const BADGE_DIRECT = new Set([
  'primary',
  'secondary',
  'info',
  'success',
  'warning',
  'destructive',
  'muted',
]);

function normalizeBadgeVariant(raw: unknown): string {
  if (typeof raw !== 'string') return 'muted';
  if (raw === 'danger' || raw === 'error') return 'destructive';
  if (raw === 'neutral') return 'muted';
  if (BADGE_DIRECT.has(raw)) return raw;
  const tone = resolveStatusTone(raw);
  return tone === 'neutral' ? 'muted' : tone;
}

const renderFreshAlert: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' && Object.hasOwn(ALERT_VARIANTS, props.variant)
    ? ALERT_VARIANTS[props.variant]!
    : 'info';
  const toneLabel = readStringProp(props, 'toneLabel', ctx);
  const title = renderOptionalSlot(props.title, ctx);
  const description = renderOptionalSlot(props.description, ctx);
  const customIcon = props.icon !== undefined ? renderOptionalSlot(props.icon, ctx) : null;
  return h(
    'div',
    {
      role: variant === 'destructive' ? 'alert' : 'status',
      class: 'ns-alert',
      ...dp('alert', 'root', {
        'data-a2ui-component': ctx.node.component,
        'data-variant': variant,
        'data-emphasis': props.emphasis === 'strong' ? 'strong' : 'subtle',
        'data-state': 'open',
      }),
      ...extractAccessibilityProps(ctx),
    },
    h(
      'span',
      sp('alert', 'icon', { 'aria-hidden': 'true' }),
      customIcon || h(Icon, { name: ALERT_ICONS[variant] ?? 'info', size: 16 }),
    ),
    h(
      'div',
      sp('alert', 'body'),
      toneLabel ? h('span', { class: 'ns-alert__sr-label' }, toneLabel) : null,
      title ? h('div', sp('alert', 'title'), title) : null,
      description || props.children !== undefined
        ? h(
          'div',
          sp('alert', 'description'),
          description || null,
          props.children !== undefined ? ctx.renderChildList(props.children) : null,
        )
        : null,
      props.action !== undefined
        ? h('div', sp('alert', 'actions'), renderOptionalSlot(props.action, ctx))
        : null,
    ),
  );
};

const renderFreshAvatar: A2uiComponentRenderer = (props, ctx) => {
  const name = readStringProp(props, 'name', ctx);
  const src = sanitizeMediaUrl(ctx.readDynamicValue(props.src), ctx.linkPolicy);
  const initials =
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') ||
    '?';
  return h(
    'span',
    {
      class: 'ns-avatar',
      ...dp('avatar', 'root', {
        'data-a2ui-component': 'Avatar',
        'data-size': typeof props.size === 'string' ? props.size : 'md',
      }),
      ...extractAccessibilityProps(ctx),
    },
    src
      ? h('img', {
        src,
        alt: name,
        class: 'ns-avatar__img',
        ...dp('avatar', 'image'),
        loading: 'lazy',
        referrerpolicy: 'no-referrer',
      })
      : h('span', sp('avatar', 'fallback'), initials),
  );
};

const renderFreshBadge: A2uiComponentRenderer = (props, ctx) =>
  h(
    'span',
    {
      class: 'ns-badge',
      ...dp('badge', 'root', {
        'data-a2ui-component': 'Badge',
        'data-variant': normalizeBadgeVariant(props.variant),
        'data-emphasis': typeof props.emphasis === 'string' ? props.emphasis : 'subtle',
      }),
      ...extractAccessibilityProps(ctx),
    },
    h('span', sp('badge', 'dot', { 'aria-hidden': 'true' })),
    h('span', dp('badge', 'label'), readStringProp(props, 'label', ctx)),
  );

const renderFreshButton: A2uiComponentRenderer = (props, ctx) => {
  const disabled = Boolean(ctx.readDynamicValue(props.disabled));
  const action = asA2uiAction(props.action);
  return h(
    'button',
    {
      type: 'button',
      class: 'ns-btn',
      ...dp('button', 'root', {
        'data-a2ui-component': 'Button',
        'data-variant': typeof props.variant === 'string' ? props.variant : 'primary',
        'data-size': typeof props.size === 'string' ? props.size : 'md',
        'data-state': disabled ? 'disabled' : 'rest',
      }),
      disabled,
      onClick: (event: Event) => {
        if (!disabled && action) void ctx.dispatchAction(action, event);
      },
      ...extractAccessibilityProps(ctx),
    },
    h(
      'span',
      dp('button', 'label'),
      props.children !== undefined
        ? ctx.renderChildList(props.children)
        : readStringProp(props, 'label', ctx),
    ),
  );
};

const renderFreshCard: A2uiComponentRenderer = (props, ctx) =>
  h(
    'article',
    {
      class: 'ns-card',
      ...dp('card', 'root', {
        'data-a2ui-component': ctx.node.component,
        'data-variant': typeof props.variant === 'string' ? props.variant : 'default',
      }),
      ...extractAccessibilityProps(ctx),
    },
    props.header !== undefined
      ? h('div', sp('card', 'header'), renderOptionalSlot(props.header, ctx))
      : null,
    h('div', sp('card', 'body'), renderOptionalSlot(props.children, ctx)),
    props.footer !== undefined
      ? h('div', sp('card', 'footer'), renderOptionalSlot(props.footer, ctx))
      : null,
  );

const renderFreshCitationChip: A2uiComponentRenderer = (props, ctx) => {
  const label = readStringProp(props, 'label', ctx) || readStringProp(props, 'title', ctx);
  const action = asA2uiAction(props.action);
  return h(
    'button',
    {
      type: 'button',
      class: 'ns-citation-chip',
      ...dp('citation-chip', 'root', { 'data-a2ui-component': 'CitationChip' }),
      onClick: (event: Event) => {
        if (action) void ctx.dispatchAction(action, event);
      },
      ...extractAccessibilityProps(ctx),
    },
    label,
  );
};

const renderFreshCodeBlock: A2uiComponentRenderer = (props, ctx) => {
  const lang = typeof props.lang === 'string' ? props.lang : undefined;
  const filename = readStringProp(props, 'filename', ctx);
  return h(
    'div',
    {
      class: 'ns-code-block',
      ...dp('code-block', 'root', { 'data-a2ui-component': 'CodeBlock', 'data-lang': lang }),
      ...extractAccessibilityProps(ctx),
    },
    filename ? h('div', sp('code-block', 'header'), filename) : null,
    h(
      'pre',
      sp('code-block', 'pre'),
      h(
        'code',
        { class: lang ? `language-${lang}` : undefined },
        readStringProp(props, 'code', ctx),
      ),
    ),
  );
};

const renderFreshProgress: A2uiComponentRenderer = (props, ctx) => {
  const max = Math.max(1, readNumberValue(ctx.readDynamicValue(props.max), 100));
  const rawVal = props.value === undefined ? undefined : ctx.readDynamicValue(props.value);
  const indeterminate = props.state === 'loading' || rawVal === undefined || rawVal === null ||
    (typeof rawVal === 'string' && rawVal.trim() === '');
  const clamped = indeterminate
    ? undefined
    : Math.max(0, Math.min(max, readNumberValue(rawVal, 0)));
  const label = readStringProp(props, 'label', ctx);
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      role: 'progressbar',
      ...(clamped !== undefined ? { 'aria-valuenow': clamped } : {}),
      'aria-valuemin': 0,
      'aria-valuemax': max,
      'aria-label': aria['aria-label'] ?? (label || 'Progress'),
      class: 'ns-progress',
      ...dp('progress', 'root', {
        'data-size': typeof props.size === 'string' ? props.size : 'md',
        'data-variant': typeof props.variant === 'string' ? props.variant : 'primary',
        'data-state': indeterminate ? 'loading' : 'rest',
        'data-a2ui-component': 'Progress',
      }),
      ...aria,
    },
    label ? h('span', { class: 'ns-progress__label', 'data-part': 'label' }, label) : null,
    h(
      'span',
      sp('progress', 'track'),
      h('span', {
        ...sp('progress', 'bar'),
        ...(clamped !== undefined
          ? { style: { width: `${Math.round((clamped / max) * 100)}%` } }
          : {}),
      }),
    ),
  );
};

const renderFreshEmptyState: A2uiComponentRenderer = (props, ctx) => {
  const title = readStringProp(props, 'title', ctx);
  const description = readStringProp(props, 'description', ctx);
  return h(
    'div',
    {
      class: 'ns-empty-state',
      ...dp('empty-state', 'root', { 'data-a2ui-component': 'EmptyState' }),
      ...extractAccessibilityProps(ctx),
    },
    title ? h('h3', { class: 'ns-empty-state__title', 'data-part': 'title' }, title) : null,
    description
      ? h('p', { class: 'ns-empty-state__description', 'data-part': 'description' }, description)
      : null,
    props.action !== undefined ? renderOptionalSlot(props.action, ctx) : null,
  );
};

const renderFreshPageHeader: A2uiComponentRenderer = (props, ctx) => {
  const eyebrow = renderOptionalSlot(props.eyebrow, ctx);
  const title = renderOptionalSlot(props.title, ctx);
  const subtitle = renderOptionalSlot(props.subtitle ?? props.description, ctx);
  const actionsNode = props.actions !== undefined ? renderOptionalSlot(props.actions, ctx) : null;
  const childrenNode = props.children !== undefined ? ctx.renderChildList(props.children) : null;
  return h(
    'header',
    {
      class: 'ns-page-header',
      ...dp('page-header', 'root', {
        'data-variant': 'default',
        'data-a2ui-component': 'PageHeader',
      }),
      ...extractAccessibilityProps(ctx),
    },
    h(
      'div',
      { class: 'ns-page-header__heading', ...dp('page-header', 'layout') },
      h(
        'div',
        { class: 'ns-stack ns-page-header__main' },
        h(
          'div',
          { class: 'ns-stack ns-page-header__intro' },
          eyebrow
            ? h('div', { class: 'ns-page-header__eyebrow', 'data-part': 'eyebrow' }, eyebrow)
            : null,
          title ? h('h1', { class: 'ns-page-header__title', 'data-part': 'title' }, title) : null,
          subtitle
            ? h(
              'div',
              { class: 'ns-page-header__description', 'data-part': 'description' },
              subtitle,
            )
            : null,
        ),
      ),
      actionsNode || childrenNode
        ? h(
          'div',
          { class: 'ns-cluster ns-page-header__actions', 'data-part': 'actions' },
          actionsNode,
          childrenNode,
        )
        : null,
    ),
  );
};

const renderFreshProse: A2uiComponentRenderer = (props, ctx) =>
  h('div', {
    class: 'ns-prose',
    ...dp('prose', 'root', { 'data-a2ui-component': 'Prose' }),
    ...extractAccessibilityProps(ctx),
  }, renderOptionalSlot(props.children ?? props.content, ctx));

const renderFreshSeparator: A2uiComponentRenderer = (props, ctx) => {
  const label = readStringProp(props, 'label', ctx);
  const common = {
    role: 'separator',
    ...dp('separator', 'root', { 'data-a2ui-component': ctx.node.component }),
    ...extractAccessibilityProps(ctx),
  };
  return label
    ? h('div', { ...common, class: 'ns-section-divider' }, label)
    : h('hr', { ...common, class: 'ns-separator' });
};

const renderFreshToolCallCard: A2uiComponentRenderer = (props, ctx) => {
  const name = readStringProp(props, 'name', ctx) || readStringProp(props, 'toolName', ctx);
  const status = typeof props.status === 'string' ? props.status : 'done';
  const summary = readStringProp(props, 'summary', ctx);
  const rawOpen = ctx.readDynamicValue(props.open);
  const isOpen = rawOpen === true || rawOpen === 'true';
  const tc = (part: string, extra?: Record<string, unknown>) =>
    sp('tool-call-card', part, extra, `ns-tool-call__${part}`);
  return h(
    'details',
    {
      class: 'ns-tool-call',
      ...dp('tool-call-card', 'root', {
        'data-a2ui-component': 'ToolCallCard',
        'data-status': status,
      }),
      open: isOpen || undefined,
      ...extractAccessibilityProps(ctx),
    },
    h(
      'summary',
      dp('tool-call-card', 'summary'),
      h(
        'span',
        tc('icon', { 'aria-hidden': 'true' }),
        h(Icon, {
          name: status === 'error' || status === 'failed'
            ? 'circle-alert'
            : status === 'done' || status === 'complete'
            ? 'circle-check'
            : 'wrench',
          size: 14,
        }),
      ),
      h('span', tc('name'), name || 'Tool'),
      renderStatusBadge(status, status),
      h(
        'span',
        tc('chevron', { 'aria-hidden': 'true' }),
        h(Icon, { name: 'chevron-down', size: 14 }),
      ),
    ),
    summary || props.children !== undefined
      ? h(
        'div',
        tc('panel'),
        summary ? h('p', { class: 'ns-a2ui-text' }, summary) : null,
        props.children !== undefined ? ctx.renderChildList(props.children) : null,
      )
      : null,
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

const renderFreshStepper: A2uiComponentRenderer = (props, ctx) => {
  const steps: unknown = ctx.readDynamicValue(props.steps);
  const descriptions = ctx.readDynamicValue(props.description) !== false;
  const connectors = ctx.readDynamicValue(props.connector) !== false;
  const orientation = readStringProp(props, 'orientation', ctx) === 'vertical'
    ? 'vertical'
    : 'horizontal';
  const items = Array.isArray(steps)
    ? steps.filter((item): item is Record<string, unknown> =>
      typeof item === 'object' && item !== null && !Array.isArray(item)
    )
    : [];
  const current = items.findIndex((item) => readStringProp(item, 'status', ctx) === 'current');
  return h(
    'ol',
    {
      class: 'ns-stepper',
      role: 'list',
      'data-a2ui-component': 'Stepper',
      ...dp('stepper', 'root', { 'data-orientation': orientation }),
      ...extractAccessibilityProps(ctx),
    },
    items.map((item, index) => {
      const rawStatus = readStringProp(item, 'status', ctx);
      const status = index === current
        ? 'current'
        : rawStatus === 'complete' || rawStatus === 'error'
        ? rawStatus
        : 'upcoming';
      const description = descriptions && readStringProp(item, 'description', ctx);
      const duration = readStringProp(item, 'duration', ctx);
      return h(
        'li',
        {
          key: readStringProp(item, 'id', ctx) || index,
          ...dp('stepper', 'step', { 'data-status': status }),
          'aria-current': status === 'current' ? 'step' : undefined,
        },
        h(
          'span',
          dp('stepper', 'indicator', { 'aria-hidden': 'true' }),
          status === 'complete'
            ? h(Icon, { name: 'check' })
            : status === 'error'
            ? h(Icon, { name: 'x' })
            : index + 1,
        ),
        h(
          'span',
          dp('stepper', 'body'),
          h('span', dp('stepper', 'title'), readStringProp(item, 'title', ctx)),
          h('span', { class: 'ns-stepper__sr' }, '(' + status + ')'),
          description && h('span', dp('stepper', 'description'), description),
          duration && h('span', dp('stepper', 'duration'), duration),
        ),
        connectors && index < items.length - 1 &&
          h('span', dp('stepper', 'connector', { 'aria-hidden': 'true' })),
      );
    }),
  );
};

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
  Stepper: renderFreshStepper,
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

/** Pre-built registry entries for the Fresh-UI wire catalog. */
export const FRESH_UI_CATALOG_COMPONENT_ENTRIES: readonly A2uiComponentRegistryEntry[] =
  buildFreshUiComponentEntries();

/** Options for {@link createFreshUiA2uiRegistry}. */
export interface CreateFreshUiA2uiRegistryOptions {
  /** Additional or overriding `(catalogId, componentName)` component renderers (including `McpApp`). */
  readonly extraEntries?: readonly A2uiComponentRegistryEntry[];
}

/**
 * Create the default multi-catalog {@link A2uiComponentRegistry} pre-populated with all 18
 * **Basic Catalog v1.0** and **Fresh-UI Catalog** renderers.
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
