import type { HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

export type ResponsiveTableAlign = 'start' | 'center' | 'end';
export type ResponsiveTablePriority = 'primary' | 'secondary' | 'tertiary';
/** Place of a value in a narrow table that shows its rows as a short list. */
export type ResponsiveTableCompact = 'start' | 'end' | 'hidden';

export interface ResponsiveTableColumn<Row> {
  key: string;
  label: string;
  header?: Renderable;
  cell: (row: Row, index: number) => Renderable;
  align?: ResponsiveTableAlign;
  priority?: ResponsiveTablePriority;
  /**
   * Turns the narrow table into a list with two sides: values at the start, values at the end, and
   * values that only the wide table shows. A table without it lists every value with its label.
   * The values must explain themselves, because the labels are only read by screen readers.
   */
  compact?: ResponsiveTableCompact;
  class?: string;
  headerClass?: string;
}

export interface ResponsiveTableProps<Row>
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  columns: readonly ResponsiveTableColumn<Row>[];
  rows: readonly Row[];
  getRowKey: (row: Row, index: number) => string | number;
  /** Highlights the selected rows. Supply a labeled control such as a checkbox in a cell. */
  isRowSelected?: (row: Row, index: number) => boolean;
  caption?: Renderable;
  /** Keep the caption as the name of the table for screen readers, without showing it. */
  captionHidden?: boolean;
  emptyState?: Renderable;
  summary?: Renderable;
  /**
   * `auto` turns the rows into cards with labels when the table gets narrow. `row` keeps the
   * columns at every width, for a short list such as a ranking. The older A2UI value `stacked`
   * works like `auto`.
   */
  layout?: 'auto' | 'row' | 'stacked';
  class?: string;
}

/**
 * Layer-3 data table block that keeps table semantics on wide screens and
 * presents row cards with generated cell labels on compact screens.
 */
export function ResponsiveTable<Row>(
  {
    columns,
    rows,
    getRowKey,
    isRowSelected,
    caption,
    captionHidden = false,
    emptyState = 'No records to display.',
    summary,
    layout = 'auto',
    class: className,
    ...props
  }: ResponsiveTableProps<Row>,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-responsive-table', className)}
      data-part='root'
      data-scope='table'
      data-layout={layout === 'row' ? 'row' : undefined}
      data-compact={columns.some((column) => column.compact) ? 'true' : undefined}
      data-empty={rows.length === 0 ? 'true' : undefined}
    >
      <div class='ns-responsive-table__scroller' data-part='scroller' data-scope='table'>
        <table class='ns-responsive-table__table' data-part='table' data-scope='table'>
          {caption && (
            <caption
              class='ns-responsive-table__caption'
              data-part='caption'
              data-scope='table'
              data-hidden={captionHidden ? 'true' : undefined}
            >
              {caption}
            </caption>
          )}
          <thead class='ns-responsive-table__head' data-part='head' data-scope='table'>
            <tr
              class='ns-responsive-table__row'
              data-type='header'
              data-part='row'
              data-scope='table'
            >
              {columns.map((column) => (
                <th
                  key={column.key}
                  class={cn('ns-responsive-table__header', column.headerClass)}
                  data-part='header'
                  data-scope='table'
                  data-align={column.align ?? 'start'}
                  scope='col'
                >
                  {column.header ?? column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody class='ns-responsive-table__body' data-part='body' data-scope='table'>
            {rows.length === 0
              ? (
                <tr class='ns-responsive-table__row' data-part='row' data-scope='table'>
                  <td
                    class='ns-responsive-table__empty'
                    data-part='empty'
                    data-scope='table'
                    colSpan={columns.length}
                  >
                    {emptyState}
                  </td>
                </tr>
              )
              : rows.map((row, rowIndex) => (
                <tr
                  key={getRowKey(row, rowIndex)}
                  data-state={isRowSelected?.(row, rowIndex) ? 'selected' : undefined}
                  class='ns-responsive-table__row'
                  data-part='row'
                  data-scope='table'
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      class={cn('ns-responsive-table__cell', column.class)}
                      data-part='cell'
                      data-scope='table'
                      data-align={column.align ?? 'start'}
                      data-label={column.label}
                      data-priority={column.priority ?? 'secondary'}
                      data-compact={column.compact}
                    >
                      <span
                        class='ns-responsive-table__cell-value'
                        data-part='cell-value'
                        data-scope='table'
                      >
                        {column.cell(row, rowIndex)}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {summary && (
        <div class='ns-responsive-table__summary' data-part='summary' data-scope='table'>
          {summary}
        </div>
      )}
    </div>
  );
}
