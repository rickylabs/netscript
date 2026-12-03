/**
 * Data visualization & tabular Fresh-UI A2UI v1.0 catalog renderers (`Chart`, `ChartBlock`,
 * `Donut`, `DataTable`, `Table`, `StatsGrid`).
 *
 * @module
 */

import { h } from 'preact';
import type { A2uiComponentRenderer } from '../domain/registry-types.ts';
import { extractAccessibilityProps, readNumberValue, readTextValue } from './render-helpers.ts';

function readStringProp(
  props: Readonly<Record<string, unknown>>,
  key: string,
  readDynamic: (v: unknown) => unknown,
): string {
  return readTextValue(readDynamic(props[key]));
}

/** Semantic Fresh-UI bar/line/donut chart renderer (`Chart`, `ChartBlock`, `Donut`). */
export const renderFreshChart: A2uiComponentRenderer = (props, ctx) => {
  const title = readStringProp(props, 'title', ctx.readDynamicValue);
  const description = readStringProp(props, 'description', ctx.readDynamicValue);
  const rawData = ctx.readDynamicValue(props.data);
  const rows = Array.isArray(rawData)
    ? rawData
      .filter((entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      )
      .map((entry) => ({
        label: readTextValue(entry.label),
        value: readNumberValue(
          entry.value ?? (Array.isArray(entry.values) ? entry.values[0] : undefined),
          0,
        ),
      }))
    : [];
  const maxVal = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-chart',
      'data-a2ui-component': ctx.node.component,
      'data-type': typeof props.type === 'string' ? props.type : 'bar',
      ...aria,
    },
    title ? h('div', { class: 'ns-chart__title' }, title) : null,
    description ? h('p', { class: 'ns-chart__description' }, description) : null,
    rows.map((row, index) =>
      h(
        'div',
        { key: index, class: 'ns-chart__row' },
        h('span', { class: 'ns-chart__label' }, row.label),
        h(
          'span',
          { class: 'ns-chart__track' },
          h('span', {
            class: 'ns-chart__bar',
            style: { width: `${Math.min(100, (Math.abs(row.value) / maxVal) * 100)}%` },
          }),
        ),
        h('span', { class: 'ns-chart__value' }, String(row.value)),
      )
    ),
  );
};

const dp = (scope: string, part: string, extra?: Record<string, unknown>) => ({
  'data-scope': scope,
  'data-part': part,
  ...extra,
});

/** Semantic Fresh-UI table renderer (`DataTable`, `Table`). */
export const renderFreshTable: A2uiComponentRenderer = (props, ctx) => {
  const caption = readStringProp(props, 'caption', ctx.readDynamicValue) ||
    readStringProp(props, 'title', ctx.readDynamicValue);
  const rawCols = ctx.readDynamicValue(props.columns);
  const rawRows = ctx.readDynamicValue(props.rows);
  const columns = Array.isArray(rawCols)
    ? rawCols.map((col, idx) => {
      if (typeof col === 'string') {
        return { key: col, header: col, align: undefined as string | undefined };
      }
      if (typeof col === 'object' && col !== null && !Array.isArray(col)) {
        const rec = col as Record<string, unknown>;
        const key = readTextValue(rec.key) || String(idx);
        return {
          key,
          header: readTextValue(rec.header ?? rec.label) || key,
          align: typeof rec.align === 'string' ? rec.align : undefined,
        };
      }
      return { key: String(idx), header: String(idx), align: undefined as string | undefined };
    })
    : [];
  const rows = Array.isArray(rawRows) ? rawRows : [];
  return h(
    'div',
    {
      class: 'ns-responsive-table ns-data-table',
      ...dp('table', 'root', {
        'data-variant': 'default',
        'data-a2ui-component': ctx.node.component,
      }),
      ...extractAccessibilityProps(ctx),
    },
    props.children !== undefined
      ? h(
        'div',
        { class: 'ns-card__header ns-data-table__header' },
        ctx.renderChildList(props.children),
      )
      : null,
    h(
      'div',
      { class: 'ns-responsive-table__scroller', ...dp('table', 'scroller') },
      h(
        'table',
        { class: 'ns-responsive-table__table', ...dp('table', 'table') },
        caption
          ? h(
            'caption',
            { class: 'ns-responsive-table__caption', ...dp('table', 'caption') },
            caption,
          )
          : null,
        columns.length > 0
          ? h(
            'thead',
            { class: 'ns-responsive-table__head', ...dp('table', 'head') },
            h(
              'tr',
              null,
              columns.map((c) =>
                h('th', {
                  key: c.key,
                  scope: 'col',
                  class: 'ns-responsive-table__header',
                  ...dp('table', 'header', { 'data-align': c.align }),
                }, c.header)
              ),
            ),
          )
          : null,
        h(
          'tbody',
          { class: 'ns-responsive-table__body', ...dp('table', 'body') },
          rows.map((row, rowIndex) => {
            const rec = typeof row === 'object' && row !== null && !Array.isArray(row)
              ? (row as Record<string, unknown>)
              : undefined;
            return h(
              'tr',
              { key: rowIndex, class: 'ns-responsive-table__row', ...dp('table', 'row') },
              columns.map((c) =>
                h(
                  'td',
                  {
                    key: c.key,
                    class: 'ns-responsive-table__cell',
                    ...dp('table', 'cell', { 'data-label': c.header, 'data-align': c.align }),
                  },
                  h('span', {
                    class: 'ns-responsive-table__cell-value',
                    ...dp('table', 'cell-value'),
                  }, rec ? readTextValue(rec[c.key]) : readTextValue(row)),
                )
              ),
            );
          }),
        ),
      ),
    ),
  );
};

/** Semantic Fresh-UI KPI stats grid renderer (`StatsGrid`). */
export const renderFreshStatsGrid: A2uiComponentRenderer = (props, ctx) => {
  const variant = typeof props.variant === 'string' ? props.variant : 'default';
  const rawItems = ctx.readDynamicValue(props.items);
  const items = Array.isArray(rawItems)
    ? rawItems.filter((x): x is Record<string, unknown> =>
      typeof x === 'object' && x !== null && !Array.isArray(x)
    )
    : [];
  const labelNode = typeof props.label === 'string' ? ctx.renderChild(props.label) : null;
  const valueNode = typeof props.value === 'string' ? ctx.renderChild(props.value) : null;
  const detailNode = typeof props.detail === 'string' ? ctx.renderChild(props.detail) : null;
  const card = (
    key: number | undefined,
    lbl: unknown,
    val: unknown,
    det: unknown,
    slot?: boolean,
  ) =>
    h(
      'article',
      {
        key,
        class: 'ns-card ns-stats-grid__card',
        ...dp('stats-grid', 'card', { 'data-variant': variant }),
      },
      h(
        'div',
        {
          class: 'ns-card__body ns-stack ns-stats-grid__body',
          'data-gap': 'sm',
          ...dp('stats-grid', 'body'),
        },
        lbl
          ? h(
            'div',
            { class: 'ns-stats-grid__header', ...dp('stats-grid', 'header') },
            h('span', { class: 'ns-stats-grid__label', ...dp('stats-grid', 'label') }, lbl),
          )
          : null,
        val !== null
          ? h(
            slot ? 'div' : 'p',
            { class: 'ns-stats-grid__value', ...dp('stats-grid', 'value') },
            val,
          )
          : null,
        det !== null
          ? h(
            slot ? 'div' : 'p',
            { class: 'ns-stats-grid__detail', ...dp('stats-grid', 'detail') },
            det,
          )
          : null,
      ),
    );
  return h(
    'div',
    {
      class: 'ns-stats-grid',
      ...dp('stats-grid', 'root', { 'data-a2ui-component': 'StatsGrid', 'data-variant': variant }),
      ...extractAccessibilityProps(ctx),
    },
    items.map((item, idx) =>
      card(
        idx,
        readTextValue(item.label),
        readTextValue(item.value),
        item.detail !== undefined ? readTextValue(item.detail) : null,
      )
    ),
    labelNode || valueNode || detailNode
      ? card(undefined, labelNode, valueNode, detailNode, true)
      : null,
    props.children !== undefined ? ctx.renderChildList(props.children) : null,
  );
};
