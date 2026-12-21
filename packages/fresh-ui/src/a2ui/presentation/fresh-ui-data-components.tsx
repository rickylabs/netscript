/**
 * Table and summary renderers (`DataTable`, `Table`, `StatsGrid`).
 *
 * @module
 */

import { h } from 'preact';
import type { A2uiComponentRenderer } from '../domain/registry-types.ts';
import {
  dp,
  extractAccessibilityProps,
  readTextValue,
  renderStatusBadge,
} from './render-helpers.ts';

const tc = (part: string, extra?: Record<string, unknown>) => ({
  class: `ns-responsive-table__${part}`,
  ...dp('table', part, extra),
});

/** Semantic Fresh-UI table renderer (`DataTable`, `Table`). */
export const renderFreshTable: A2uiComponentRenderer = (props, ctx) => {
  const rawCap = props.caption ?? props.title ?? props.label;
  const caption = typeof rawCap === 'string' && ctx.getSurfaceState()?.components.has(rawCap)
    ? ctx.renderChild(rawCap)
    : readTextValue(ctx.readDynamicValue(rawCap)) || null;
  const rawCols = ctx.readDynamicValue(props.columns);
  const rawRows = ctx.readDynamicValue(props.rows);
  const columns = Array.isArray(rawCols)
    ? rawCols.map((col, idx) => {
      if (typeof col === 'string') {
        return { key: col, header: col, align: undefined as string | undefined, isStatus: false };
      }
      if (typeof col === 'object' && col !== null && !Array.isArray(col)) {
        const rec = col as Record<string, unknown>;
        const key = readTextValue(rec.key) || String(idx);
        return {
          key,
          header: readTextValue(rec.header ?? rec.label) || key,
          align: typeof rec.align === 'string' ? rec.align : undefined,
          isStatus: rec.cell === 'status' || rec.kind === 'status' || rec.format === 'status' ||
            rec.variant === 'status',
        };
      }
      return {
        key: String(idx),
        header: String(idx),
        align: undefined as string | undefined,
        isStatus: false,
      };
    })
    : [];
  const rows = Array.isArray(rawRows) ? rawRows : [];
  return h(
    'div',
    {
      class: 'ns-responsive-table ns-data-table',
      ...dp('table', 'root', {
        'data-variant': 'default',
        'data-layout': props.layout === 'row' ? 'row' : undefined,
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
      tc('scroller'),
      h(
        'table',
        tc('table'),
        caption ? h('caption', tc('caption'), caption) : null,
        columns.length > 0
          ? h(
            'thead',
            tc('head'),
            h(
              'tr',
              null,
              columns.map((c) =>
                h(
                  'th',
                  { key: c.key, scope: 'col', ...tc('header', { 'data-align': c.align }) },
                  c.header,
                )
              ),
            ),
          )
          : null,
        h(
          'tbody',
          tc('body'),
          rows.map((row, rowIndex) => {
            const rec = typeof row === 'object' && row !== null && !Array.isArray(row)
              ? (row as Record<string, unknown>)
              : undefined;
            return h(
              'tr',
              { key: rowIndex, ...tc('row') },
              columns.map((c) => {
                const text = readTextValue(rec ? rec[c.key] : row);
                return h(
                  'td',
                  { key: c.key, ...tc('cell', { 'data-label': c.header, 'data-align': c.align }) },
                  h(
                    'span',
                    tc('cell-value'),
                    c.isStatus && text ? renderStatusBadge(text, text) : text,
                  ),
                );
              }),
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
  const sc = (part: string, extra?: Record<string, unknown>) => ({
    class: `ns-stats-grid__${part}`,
    ...dp('stats-grid', part, extra),
  });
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
        lbl ? h('div', sc('header'), h('span', sc('label'), lbl)) : null,
        val !== null ? h(slot ? 'div' : 'p', sc('value'), val) : null,
        det !== null ? h(slot ? 'div' : 'p', sc('detail'), det) : null,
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
