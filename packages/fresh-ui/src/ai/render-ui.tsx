/**
 * @module
 * @deprecated Use `@netscript/fresh-ui/a2ui` (`<A2uiSurface>` and `FRESH_UI_A2UI_CATALOG`)
 * instead. Retained in `0.0.11` as a compatibility adapter preserving all 8 legacy block types
 * (`stack`, `grid`, `section`, `chart`, `metric`, `table`, `list`, `card`), unknown-node
 * fallback, and `RENDER_UI_MAX_DEPTH = 6`.
 */

import type { ComponentChildren } from 'preact';
import type { A2uiComponentNode } from '@netscript/ai/a2ui';
import type { RenderUiToolInput } from '@netscript/ai/tools';
export type { RenderUiToolInput } from '@netscript/ai/tools';

/**
 * Maximum recursive block depth accepted by the generative-UI renderer.
 *
 * @deprecated Use `A2UI_DEFAULT_MAX_DEPTH` from `@netscript/fresh-ui/a2ui`.
 */
export const RENDER_UI_MAX_DEPTH = 6;

/**
 * Curated block categories accepted by the generative-UI renderer.
 *
 * @deprecated Use `@netscript/fresh-ui/a2ui` catalogs instead.
 */
export type RenderUiBlockCategory = 'layout' | 'viz' | 'data';

/**
 * Curated block type names accepted by the generative-UI renderer.
 *
 * @deprecated Use `@netscript/fresh-ui/a2ui` component schemas instead.
 */
export type RenderUiBlockType =
  | 'stack'
  | 'grid'
  | 'section'
  | 'chart'
  | 'metric'
  | 'table'
  | 'list'
  | 'card';

/**
 * Named fallback reasons emitted when a payload cannot be rendered safely.
 *
 * @deprecated Use `A2uiSurfaceFallbackReason` from `@netscript/fresh-ui/a2ui`.
 */
export type RenderUiFallbackReason = 'max-depth' | 'unknown-type' | 'invalid-node';

/**
 * Structural Preact node returned by the generative-UI renderer.
 *
 * @deprecated Use `<A2uiSurface>` from `@netscript/fresh-ui/a2ui`.
 */
export interface RenderUiNode {
  /** Render target for the generated node. */
  readonly type: unknown;
  /** Props attached to the generated node. */
  readonly props: unknown;
  /** Optional key attached to the generated node. */
  readonly key: unknown;
}

/**
 * Structural A2UI v1.0 `createSurface` message emitted by {@link adaptRenderUiPayloadToA2ui}.
 *
 * @deprecated Use `CreateSurfaceMessage` from `@netscript/ai/a2ui` directly.
 */
export interface RenderUiAdaptedSurfaceMessage {
  /** A2UI protocol version (`"1.0"`). */
  readonly version: '1.0';
  /** Surface payload targeting the Fresh-UI A2UI v1.0 catalog. */
  readonly createSurface: {
    /** Surface identifier. */
    readonly surfaceId: string;
    /** Target catalog URI (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`). */
    readonly catalogId: string;
    /** Flat adjacency list of adapted A2UI component nodes. */
    readonly components: readonly A2uiComponentNode[];
  };
}

/**
 * Public category-to-block vocabulary used by the renderer whitelist.
 *
 * @deprecated Use `FRESH_UI_A2UI_CATALOG` from `@netscript/fresh-ui/a2ui`.
 */
export const RENDER_UI_BLOCK_CATEGORIES: Readonly<
  Record<RenderUiBlockCategory, readonly string[]>
> = Object.freeze({
  layout: Object.freeze(['stack', 'grid', 'section']),
  viz: Object.freeze(['chart', 'metric']),
  data: Object.freeze(['table', 'list', 'card']),
});

/**
 * Options for {@link renderUiPayload}.
 *
 * @deprecated Use `A2uiSurfaceProps` from `@netscript/fresh-ui/a2ui`.
 */
export interface RenderUiOptions {
  /** Maximum recursive depth before a safe fallback is rendered. */
  readonly maxDepth?: number;
}

/**
 * Props accepted by {@link RenderUiSurface}.
 *
 * @deprecated Use `A2uiSurfaceProps` from `@netscript/fresh-ui/a2ui`.
 */
export interface RenderUiSurfaceProps extends RenderUiOptions {
  /** Validated `render_ui` tool input from `@netscript/ai/tools`. */
  readonly payload: RenderUiToolInput;
}

type RenderContext = { readonly maxDepth: number };

const FRESH_UI_CATALOG_URI = 'https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json';
const BASIC_CATALOG_URI = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const BASIC_ADAPTED_BLOCKS = new Set<string>(['stack', 'grid', 'list']);

const BLOCK_TYPES = new Set<string>([
  ...RENDER_UI_BLOCK_CATEGORIES.layout,
  ...RENDER_UI_BLOCK_CATEGORIES.viz,
  ...RENDER_UI_BLOCK_CATEGORIES.data,
]);
const LAYOUT_TYPES = new Set<string>(RENDER_UI_BLOCK_CATEGORIES.layout);
const VIZ_TYPES = new Set<string>(RENDER_UI_BLOCK_CATEGORIES.viz);
const DATA_TYPES = new Set<string>(RENDER_UI_BLOCK_CATEGORIES.data);

const LEGACY_TO_A2UI_COMPONENT: Readonly<Record<string, string>> = Object.freeze({
  stack: 'Column',
  grid: 'Row',
  section: 'Panel',
  metric: 'StatsGrid',
  table: 'DataTable',
  list: 'List',
  card: 'Card',
});

/**
 * Compatibility adapter translating a legacy `render_ui` payload into a deterministic A2UI v1.0
 * `createSurface` message targeting the Fresh-UI A2UI catalog.
 *
 * @deprecated Migrate callers directly to `@netscript/ai/a2ui` and `@netscript/fresh-ui/a2ui`.
 */
export function adaptRenderUiPayloadToA2ui(
  payload: RenderUiToolInput,
  options: {
    readonly maxDepth?: number;
    readonly surfaceId?: string;
    /** Pass CHARTS_CATALOG_ID from @netscript/charts/a2ui to draw horizontal bars. */
    readonly chartCatalogId?: string;
  } = {},
): RenderUiAdaptedSurfaceMessage {
  const maxDepth = normalizeMaxDepth(options.maxDepth);
  const surfaceId = options.surfaceId ?? 'legacy-render-ui';
  const components: A2uiComponentNode[] = [];
  let seq = 0;

  const visit = (
    type: string,
    props: Readonly<Record<string, unknown>>,
    title: string | undefined,
    depth: number,
    id: string,
  ): void => {
    if (depth > maxDepth || !BLOCK_TYPES.has(type)) {
      components.push({
        id,
        '@catalogId': BASIC_CATALOG_URI,
        component: 'Text',
        text: depth > maxDepth ? 'Maximum depth exceeded' : 'Unsupported block',
      });
      return;
    }
    if (type === 'chart') {
      const heading = title || 'Chart';
      const data = readArray(props, 'data');
      if (options.chartCatalogId) {
        components.push({
          id,
          '@catalogId': options.chartCatalogId,
          component: 'Ranking',
          title: heading,
          data,
          name: 'label',
          value: 'value',
        });
      } else {
        const rows = data.map(normalizeChartDatum).filter(isChartDatum);
        const children = [heading, ...rows.map((row) => `${row.label}: ${row.value}`)].map(
          (text) => {
            const child = `legacy_${++seq}`;
            components.push({
              id: child,
              '@catalogId': BASIC_CATALOG_URI,
              component: 'Text',
              text,
            });
            return child;
          },
        );
        components.push({ id, '@catalogId': BASIC_CATALOG_URI, component: 'List', children });
      }
      return;
    }
    const isBasic = BASIC_ADAPTED_BLOCKS.has(type);
    const isContainer = isBasic || type === 'section' || type === 'card';
    const childIds: string[] = [];
    if (title && isContainer) {
      seq += 1;
      const headingId = `legacy_${seq}`;
      childIds.push(headingId);
      components.push({
        id: headingId,
        '@catalogId': BASIC_CATALOG_URI,
        component: 'Text',
        text: title,
      });
    }
    if (isContainer) {
      const rawChildren = props.children ?? props.items ?? props.content;
      const childList = Array.isArray(rawChildren)
        ? rawChildren
        : rawChildren !== undefined
        ? [rawChildren]
        : [];
      for (const entry of childList) {
        if (isPrimitive(entry) && entry !== null && entry !== undefined) {
          seq += 1;
          const textId = `legacy_${seq}`;
          childIds.push(textId);
          components.push({
            id: textId,
            '@catalogId': BASIC_CATALOG_URI,
            component: 'Text',
            text: String(entry),
          });
          continue;
        }
        if (!isRecord(entry)) continue;
        const childType = readString(entry, 'type') ?? readString(entry, 'component');
        if (!childType) continue;
        seq += 1;
        const childId = `legacy_${seq}`;
        childIds.push(childId);
        visit(
          childType,
          readRecord(entry, 'props') ?? entry,
          readString(entry, 'title'),
          depth + 1,
          childId,
        );
      }
    }
    const node: A2uiComponentNode & Record<string, unknown> = {
      id,
      ...(isBasic ? { '@catalogId': BASIC_CATALOG_URI } : {}),
      component: LEGACY_TO_A2UI_COMPONENT[type] ?? 'Card',
    };
    if (isBasic) {
      node.children = childIds;
    } else if (childIds.length > 0 && (type === 'section' || type === 'card')) {
      node.children = childIds;
    }
    if (type === 'table') {
      if (Array.isArray(props.columns)) node.columns = props.columns;
      if (Array.isArray(props.rows)) node.rows = props.rows;
      const caption = title ?? readString(props, 'caption');
      if (caption) {
        seq += 1;
        const captionId = `legacy_${seq}`;
        components.push({
          id: captionId,
          '@catalogId': BASIC_CATALOG_URI,
          component: 'Text',
          text: caption,
        });
        node.children = [captionId];
      }
    }
    if (type === 'metric') {
      const label = readString(props, 'label') ?? title ?? 'Metric';
      const value = readText(props, 'value') ?? '0';
      const detail = readText(props, 'detail');
      seq += 1;
      const labelId = `legacy_${seq}`;
      components.push({
        id: labelId,
        '@catalogId': BASIC_CATALOG_URI,
        component: 'Text',
        text: label,
      });
      seq += 1;
      const valueId = `legacy_${seq}`;
      components.push({
        id: valueId,
        '@catalogId': BASIC_CATALOG_URI,
        component: 'Text',
        text: value,
      });
      node.label = labelId;
      node.value = valueId;
      if (detail) {
        seq += 1;
        const detailId = `legacy_${seq}`;
        components.push({
          id: detailId,
          '@catalogId': BASIC_CATALOG_URI,
          component: 'Text',
          text: detail,
        });
        node.detail = detailId;
      }
    }
    components.push(node);
  };

  visit(payload.component, payload.props ?? {}, payload.title, 0, 'root');
  return {
    version: '1.0',
    createSurface: { surfaceId, catalogId: FRESH_UI_CATALOG_URI, components },
  };
}

/**
 * Renders a validated `render_ui` payload into safe, bounded Preact DOM.
 *
 * @deprecated Use `<A2uiSurface>` from `@netscript/fresh-ui/a2ui` instead.
 * @param payload - The `render_ui` input validated by `@netscript/ai/tools`.
 * @param options - Optional renderer guard configuration.
 * @returns A Preact node using only the curated Fresh UI block vocabulary.
 *
 * @example
 * ```tsx
 * import { renderUiPayload } from "@netscript/fresh-ui/ai/render-ui";
 *
 * const node = renderUiPayload({
 *   component: "stack",
 *   props: {
 *     children: [{ type: "metric", props: { label: "Latency", value: "42 ms" } }],
 *   },
 * });
 * ```
 */
export function renderUiPayload(
  payload: RenderUiToolInput,
  options: RenderUiOptions = {},
): RenderUiNode {
  return renderBlock(
    payload.component,
    payload.props ?? {},
    payload.title,
    0,
    { maxDepth: normalizeMaxDepth(options.maxDepth) },
  );
}

/**
 * Component wrapper around {@link renderUiPayload} for JSX call sites.
 *
 * @deprecated Use `<A2uiSurface>` from `@netscript/fresh-ui/a2ui` instead.
 * @param props - A validated payload plus optional guard settings.
 * @returns A Preact node using only the curated Fresh UI block vocabulary.
 *
 * @example
 * ```tsx
 * import { RenderUiSurface } from "@netscript/fresh-ui/ai/render-ui";
 *
 * <RenderUiSurface payload={{ component: "card", title: "Summary" }} />;
 * ```
 */
export function RenderUiSurface(props: RenderUiSurfaceProps): RenderUiNode {
  return renderUiPayload(props.payload, { maxDepth: props.maxDepth });
}

function normalizeMaxDepth(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return RENDER_UI_MAX_DEPTH;
  return Math.floor(value);
}

function renderNode(node: unknown, depth: number, context: RenderContext): ComponentChildren {
  if (depth > context.maxDepth) return renderFallback('max-depth');
  if (isPrimitive(node)) return node;
  if (Array.isArray(node)) {
    return node.map((child, index) => (
      <span class='ns-render-ui__fragment' data-index={index}>
        {renderNode(child, depth + 1, context)}
      </span>
    ));
  }
  if (!isRecord(node)) return renderFallback('invalid-node');
  const type = readString(node, 'type') ?? readString(node, 'component');
  if (type === undefined) return renderFallback('invalid-node');
  return renderBlock(
    type,
    readRecord(node, 'props') ?? node,
    readString(node, 'title'),
    depth,
    context,
  );
}

function renderBlock(
  type: string,
  props: Readonly<Record<string, unknown>>,
  title: string | undefined,
  depth: number,
  context: RenderContext,
): RenderUiNode {
  if (depth > context.maxDepth) return renderFallback('max-depth');
  if (!BLOCK_TYPES.has(type)) return renderFallback('unknown-type');
  if (LAYOUT_TYPES.has(type)) return renderLayoutBlock(type, props, title, depth, context);
  if (VIZ_TYPES.has(type)) return renderVizBlock(type, props, title);
  if (DATA_TYPES.has(type)) return renderDataBlock(type, props, title, depth, context);
  return renderFallback('unknown-type');
}

function renderLayoutBlock(
  type: string,
  props: Readonly<Record<string, unknown>>,
  title: string | undefined,
  depth: number,
  context: RenderContext,
): RenderUiNode {
  const children = renderChildren(props, depth, context);
  if (type === 'grid') {
    return (
      <div class='ns-grid ns-render-ui' data-variant='layout' data-render-ui-type='grid'>
        {title ? <h3 class='ns-render-ui__title'>{title}</h3> : null}
        {children}
      </div>
    );
  }
  if (type === 'section') {
    return (
      <section
        class='ns-section ns-stack ns-render-ui'
        data-variant='layout'
        data-render-ui-type='section'
      >
        {title ? <h2 class='ns-render-ui__title'>{title}</h2> : null}
        {children}
      </section>
    );
  }
  return (
    <div class='ns-stack ns-render-ui' data-variant='layout' data-render-ui-type='stack'>
      {title ? <h3 class='ns-render-ui__title'>{title}</h3> : null}
      {children}
    </div>
  );
}

function renderVizBlock(
  type: string,
  props: Readonly<Record<string, unknown>>,
  title: string | undefined,
): RenderUiNode {
  if (type === 'chart') {
    const rows = readArray(props, 'data').map(normalizeChartDatum).filter(isChartDatum);
    return (
      <div class='ns-render-ui' data-variant='viz' data-render-ui-type='chart'>
        <h3 class='ns-render-ui__title'>{title || 'Chart'}</h3>
        <dl>
          {rows.map((row, index) => (
            <div key={index}>
              <dt>{row.label}</dt>
              <dd>{formatNumber(row.value)}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  const detail = readText(props, 'detail');
  return (
    <article
      class='ns-card ns-stats-grid__card ns-render-ui'
      data-variant='viz'
      data-render-ui-type='metric'
    >
      <div class='ns-card__body ns-stack ns-stats-grid__body' data-gap='sm'>
        <div class='ns-stats-grid__header'>
          <span class='ns-stats-grid__label'>
            {readString(props, 'label') ?? title ?? 'Metric'}
          </span>
        </div>
        <p class='ns-stats-grid__value'>{readText(props, 'value') ?? '0'}</p>
        {detail ? <p class='ns-stats-grid__detail'>{detail}</p> : null}
      </div>
    </article>
  );
}

function renderDataBlock(
  type: string,
  props: Readonly<Record<string, unknown>>,
  title: string | undefined,
  depth: number,
  context: RenderContext,
): RenderUiNode {
  if (type === 'table') return renderTableBlock(props, title);
  if (type === 'list') {
    return (
      <ul class='ns-render-ui ns-render-ui__list' data-variant='data' data-render-ui-type='list'>
        {title ? <li class='ns-render-ui__title'>{title}</li> : null}
        {readArray(props, 'items').map((item) => (
          <li class='ns-render-ui__list-item'>{renderNode(item, depth + 1, context)}</li>
        ))}
      </ul>
    );
  }
  return (
    <article class='ns-card ns-render-ui' data-variant='data' data-render-ui-type='card'>
      {title
        ? (
          <div class='ns-card__header'>
            <p class='ns-card__title'>{title}</p>
          </div>
        )
        : null}
      <div class='ns-card__body'>{renderChildren(props, depth, context)}</div>
    </article>
  );
}

function renderTableBlock(
  props: Readonly<Record<string, unknown>>,
  title: string | undefined,
): RenderUiNode {
  const columns = readArray(props, 'columns').map(normalizeColumn).filter(isColumn);
  const rows = readArray(props, 'rows').filter(isRecord);
  return (
    <div class='ns-data-table ns-render-ui' data-variant='data' data-render-ui-type='table'>
      {title ? <div class='ns-data-table__header'>{title}</div> : null}
      <div class='ns-data-table__body'>
        {columns.length > 0
          ? (
            <div class='ns-data-table__row' data-type='header'>
              {columns.map((column) => <span key={column.key}>{column.header}</span>)}
            </div>
          )
          : null}
        {rows.map((row, index) => (
          <div class='ns-data-table__row' key={index}>
            {columns.map((column) => <span key={column.key}>{readCell(row, column.key)}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}

function renderChildren(
  props: Readonly<Record<string, unknown>>,
  depth: number,
  context: RenderContext,
): ComponentChildren {
  const children = props.children ?? props.items ?? props.content;
  return children === undefined ? null : renderNode(children, depth + 1, context);
}

function renderFallback(reason: RenderUiFallbackReason): RenderUiNode {
  return (
    <div role='status' class='ns-render-ui-fallback' data-render-ui-fallback={reason}>
      Unable to render generated UI.
    </div>
  );
}

type ChartDatum = { readonly label: string; readonly value: number };
type Column = { readonly key: string; readonly header: string };

function normalizeChartDatum(value: unknown): ChartDatum | undefined {
  if (!isRecord(value)) return undefined;
  const label = readString(value, 'label');
  const rawValue = value.value;
  if (label === undefined || typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
    return undefined;
  }
  return { label, value: rawValue };
}

function isChartDatum(value: ChartDatum | undefined): value is ChartDatum {
  return value !== undefined;
}

function normalizeColumn(value: unknown): Column | undefined {
  if (typeof value === 'string' && value.length > 0) return { key: value, header: value };
  if (!isRecord(value)) return undefined;
  const key = readString(value, 'key');
  return key === undefined ? undefined : { key, header: readString(value, 'header') ?? key };
}

function isColumn(value: Column | undefined): value is Column {
  return value !== undefined;
}

function readCell(row: Readonly<Record<string, unknown>>, key: string): ComponentChildren {
  const value = row[key];
  return isPrimitive(value) ? value : '';
}

function readText(record: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = record[key];
  return isPrimitive(value) && value !== null && value !== undefined ? String(value) : undefined;
}

function readString(record: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readRecord(
  record: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> | undefined {
  const value = record[key];
  return isRecord(value) ? value : undefined;
}

function readArray(record: Readonly<Record<string, unknown>>, key: string): readonly unknown[] {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPrimitive(
  value: unknown,
): value is string | number | bigint | boolean | null | undefined {
  return value === null || value === undefined || typeof value === 'string' ||
    typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean';
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}
