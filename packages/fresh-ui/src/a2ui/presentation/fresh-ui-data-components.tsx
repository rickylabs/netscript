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

/** Semantic Fresh-UI table renderer (`DataTable`, `Table`). */
export const renderFreshTable: A2uiComponentRenderer = (props, ctx) => {
  const caption = readStringProp(props, 'caption', ctx.readDynamicValue) ||
    readStringProp(props, 'title', ctx.readDynamicValue);
  const rawCols = ctx.readDynamicValue(props.columns);
  const rawRows = ctx.readDynamicValue(props.rows);
  const columns = Array.isArray(rawCols)
    ? rawCols.map((col, idx) => {
      if (typeof col === 'string') return { key: col, header: col };
      if (typeof col === 'object' && col !== null && !Array.isArray(col)) {
        const rec = col as Record<string, unknown>;
        const key = readTextValue(rec.key) || String(idx);
        return { key, header: readTextValue(rec.header ?? rec.label) || key };
      }
      return { key: String(idx), header: String(idx) };
    })
    : [];
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const aria = extractAccessibilityProps(ctx);
  return h(
    'div',
    {
      class: 'ns-data-table',
      'data-a2ui-component': ctx.node.component,
      ...aria,
    },
    props.children !== undefined
      ? h('div', { class: 'ns-data-table__header' }, ctx.renderChildList(props.children))
      : null,
    h(
      'table',
      { class: 'ns-table' },
      caption ? h('caption', null, caption) : null,
      columns.length > 0
        ? h('thead', null, h('tr', null, columns.map((c) => h('th', { key: c.key }, c.header))))
        : null,
      h(
        'tbody',
        null,
        rows.map((row, rowIndex) => {
          const rec = typeof row === 'object' && row !== null && !Array.isArray(row)
            ? (row as Record<string, unknown>)
            : undefined;
          return h(
            'tr',
            { key: rowIndex },
            columns.map((c) =>
              h('td', { key: c.key }, rec ? readTextValue(rec[c.key]) : readTextValue(row))
            ),
          );
        }),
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
  const aria = extractAccessibilityProps(ctx);
  const labelNode = typeof props.label === 'string' ? ctx.renderChild(props.label) : null;
  const valueNode = typeof props.value === 'string' ? ctx.renderChild(props.value) : null;
  const detailNode = typeof props.detail === 'string' ? ctx.renderChild(props.detail) : null;
  const hasSlotStat = labelNode !== null || valueNode !== null || detailNode !== null;
  return h(
    'div',
    {
      class: 'ns-stats-grid',
      'data-a2ui-component': 'StatsGrid',
      'data-variant': variant,
      ...aria,
    },
    items.map((item, idx) =>
      h(
        'article',
        { key: idx, class: 'ns-card ns-stats-grid__card' },
        h('span', { class: 'ns-stats-grid__label' }, readTextValue(item.label)),
        h('p', { class: 'ns-stats-grid__value' }, readTextValue(item.value)),
        item.detail !== undefined
          ? h('p', { class: 'ns-stats-grid__detail' }, readTextValue(item.detail))
          : null,
      )
    ),
    hasSlotStat
      ? h(
        'article',
        { class: 'ns-card ns-stats-grid__card' },
        labelNode ? h('div', { class: 'ns-stats-grid__label' }, labelNode) : null,
        valueNode ? h('div', { class: 'ns-stats-grid__value' }, valueNode) : null,
        detailNode ? h('div', { class: 'ns-stats-grid__detail' }, detailNode) : null,
      )
      : null,
    props.children !== undefined ? ctx.renderChildList(props.children) : null,
  );
};
