import type { ComponentChildren, VNode } from 'preact';
import { useState } from 'preact/hooks';
import { type AxisMessages, fill } from '../../domain/messages.ts';
import { readColumn } from '../../domain/rows.ts';
import { DASH, numberFormat } from '../../model/axes/texts.ts';
import type { ChartModel, PlacedGroup } from '../../model/chart-model.ts';
import type { Column } from '../../model/point.ts';
import { inBrowser } from '../../runtime/environment.ts';

/** A table of 100,000 rows would be 5 MB of HTML. */
const MOST = 500;

interface ValueTableProps {
  readonly id: string;
  readonly model: ChartModel;
  readonly columns: readonly Column[];
  readonly messages: AxisMessages;
  readonly locale: string;
  /** The heading of the first column. */
  readonly heading: string;
  /** Leave the rows out while the table is closed, because they change all the time. */
  readonly lazy: boolean;
}

/** The sum of a group, in the column that it adds up. */
function GroupSum({ group, columns, model, messages }: {
  readonly group: PlacedGroup;
  readonly columns: readonly Column[];
  readonly model: ChartModel;
  readonly messages: AxisMessages;
}): VNode | null {
  const { label, total, y } = group;
  if (total === undefined) return null;
  const own = columns.findIndex((column) => column.y === y);
  return (
    <tr data-part='sum'>
      <th scope='row'>{fill(messages.totalOf, { name: label })}</th>
      {own < 0
        ? <td colSpan={columns.length}>{model.full(total)}</td>
        : columns.map(({ key }, i) => <td key={key}>{i === own && model.full(total)}</td>)}
    </tr>
  );
}

/** The values of every series. It shows everything that the drawing shows. */
export function ValueTable(
  { id, model, columns, messages, locale, heading, lazy }: ValueTableProps,
): VNode {
  const [open, setOpen] = useState(false);
  const [first, last] = model.shown;
  const total = last - first + 1;
  const cell = (row: number, y: string): ComponentChildren => {
    const text = model.full(readColumn(model.rows[row], y));
    if (text !== DASH) return text;
    return (
      <>
        <span aria-hidden='true'>{DASH}</span>
        <span class='ns-plot-words'>{messages.missing}</span>
      </>
    );
  };
  const sums = new Map(model.groups.map((group) => [group.last, group]));
  const count = numberFormat(locale);
  return (
    <details
      data-part='data'
      onToggle={inBrowser((event) => setOpen(event.currentTarget.open))}
    >
      <summary>{messages.table}</summary>
      <div data-part='scroll' tabIndex={0} role='region' aria-labelledby={`${id}t`}>
        <table>
          <thead>
            <tr>
              <th scope='col'>{heading}</th>
              {columns.map(({ key, label }) => <th key={key} scope='col'>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {(open || !lazy) && model.keys.slice(first, first + Math.min(total, MOST))
              .flatMap((key, i) => {
                const group = sums.get(first + i);
                return [
                  <tr key={key}>
                    <th scope='row'>{model.label(first + i)}</th>
                    {columns.map(({ key, y }) => <td key={key}>{cell(first + i, y)}</td>)}
                  </tr>,
                  group && <GroupSum key={group.key} {...{ group, columns, model, messages }} />,
                ];
              })}
          </tbody>
        </table>
        {total > MOST && (
          <p>
            {fill(messages.tableLimit, { shown: count.format(MOST), total: count.format(total) })}
          </p>
        )}
      </div>
    </details>
  );
}
