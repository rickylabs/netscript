import type { ComponentChildren, VNode } from 'preact';
import { useState } from 'preact/hooks';
import { fill } from '../../domain/messages.ts';
import { readColumn } from '../../domain/rows.ts';
import { numberFormat } from '../../model/axes/formats.ts';
import { DASH } from '../../model/axes/texts.ts';
import { inBrowser } from '../../runtime/environment.ts';
import type { HeldMark, TableContext } from '../create-mark.ts';

/** A table of 100,000 rows would be 5 MB of HTML. */
const MOST = 500;

interface ValueTableProps extends TableContext {
  readonly id: string;
  readonly marks: readonly HeldMark[];
  readonly locale: string;
  /** The heading of the first column. */
  readonly heading: string;
  /** Leave the rows out while the table is closed, because they change all the time. */
  readonly lazy: boolean;
}

/** The values of every series. It shows everything that the drawing shows. */
export function ValueTable(
  { id, marks, model, columns, messages, locale, heading, lazy }: ValueTableProps,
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
  const sums = marks.map((mark) => mark.sums?.(mark.props, { model, columns, messages }));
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
              .flatMap((key, i) => [
                <tr key={key}>
                  <th scope='row'>{model.label(first + i)}</th>
                  {columns.map(({ key, y }) => <td key={key}>{cell(first + i, y)}</td>)}
                </tr>,
                sums.map((rows) => rows?.get(first + i)),
              ])}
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
