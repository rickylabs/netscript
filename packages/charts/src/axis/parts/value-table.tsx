import type { ComponentChildren, VNode } from 'preact';
import { useState } from 'preact/hooks';
import { fill } from '../../domain/messages.ts';
import { numberFormat } from '../../model/axes/formats.ts';
import { DASH } from '../../model/axes/number-texts.ts';
import { inBrowser } from '../../runtime/environment.ts';
import type { HeldMark, TableContext } from '../create-mark.ts';

/** A table of 100,000 rows would be 5 MB of HTML. */
const MOST = 500;

interface ValueTableProps extends Omit<TableContext, 'cell'> {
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
  const cell = (value: unknown): ComponentChildren => {
    const text = model.full(value);
    if (text !== DASH) return <bdi>{text}</bdi>;
    return (
      <>
        <span aria-hidden='true'>{DASH}</span>
        <span class='ns-plot-words'>{messages.missing}</span>
      </>
    );
  };
  const more = marks.map((mark) => mark.rows?.(mark.props, { model, columns, messages, cell }));
  const after = (row: number) => more.map((rows) => rows?.get(row));
  const count = numberFormat(locale);
  return (
    <details
      data-part='data'
      onToggle={inBrowser((event) => setOpen(event.currentTarget.open))}
    >
      <summary>
        <bdi>{messages.table}</bdi>
      </summary>
      <div data-part='scroll' tabIndex={0} role='region' aria-labelledby={`${id}t`}>
        <table>
          <thead>
            <tr>
              <th scope='col'>
                <bdi>{heading}</bdi>
              </th>
              {columns.map(({ key, label }) => (
                <th key={key} scope='col'>
                  <bdi>{label}</bdi>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(open || !lazy) && [
              after(first - 1),
              ...model.keys.slice(first, first + Math.min(total, MOST)).flatMap((key, i) => [
                <tr key={key}>
                  <th scope='row'>
                    <bdi>{model.label(first + i)}</bdi>
                  </th>
                  {columns.map(({ key, read }) => <td key={key}>{cell(read(first + i))}</td>)}
                </tr>,
                after(first + i),
              ]),
            ]}
          </tbody>
        </table>
        {total > MOST && (
          <p>
            <bdi>
              {fill(messages.tableLimit, { shown: count.format(MOST), total: count.format(total) })}
            </bdi>
          </p>
        )}
      </div>
    </details>
  );
}
