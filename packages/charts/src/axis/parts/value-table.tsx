import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import { type ChartMessages, fill } from '../../domain/messages.ts';
import { DASH } from '../../model/axes/texts.ts';
import type { ChartModel } from '../../model/chart-model.ts';
import type { Column } from '../../model/point.ts';
import { inBrowser } from '../../runtime/environment.ts';

/** A table of 100,000 rows would be 5 MB of HTML. */
const MOST = 500;

interface ValueTableProps {
  readonly id: string;
  readonly model: ChartModel;
  readonly columns: readonly Column[];
  readonly messages: ChartMessages;
  readonly locale: string;
  /** The heading of the first column. */
  readonly heading: string;
  /** Leave the rows out while the table is closed, because they change all the time. */
  readonly lazy: boolean;
}

/** The values of every series. It shows everything that the drawing shows. */
export function ValueTable(
  { id, model, columns, messages, locale, heading, lazy }: ValueTableProps,
): VNode {
  const [open, setOpen] = useState(false);
  const [first, last] = model.shown;
  const total = last - first + 1;
  const cell = (value: unknown) => {
    const text = model.full(value);
    if (text !== DASH) return text;
    return (
      <>
        <span aria-hidden='true'>{DASH}</span>
        <span class='ns-plot-words'>{messages.missing}</span>
      </>
    );
  };
  const count = new Intl.NumberFormat(locale);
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
              .map((key, i) => (
                <tr key={key}>
                  <th scope='row'>{model.label(first + i)}</th>
                  {columns.map(({ key, source }) => <td key={key}>{cell(source[first + i])}</td>)}
                </tr>
              ))}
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
