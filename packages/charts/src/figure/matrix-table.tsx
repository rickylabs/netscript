import type { VNode } from 'preact';
import type { ChartMessages } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName } from '../domain/rows.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { between, longestOf, totalOf } from '../model/figure-rows.ts';
import { namePlaces, type PlacedLabel } from '../model/label-places.ts';
import { type Matrix, readMatrix, tintOf } from '../model/matrix.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { type FigureTexts, useTexts } from '../runtime/use-texts.ts';
import { type Amounts, amountsOf } from './amount.tsx';
import { Along } from './labels.tsx';
import { ValueDetails, ValueRows } from './value-rows.tsx';
import '../styles/matrix.sheet.ts';

/** What `Hours` and `Cohort` have in common. */
interface MatrixProps<Row> extends Pick<ChartProps, 'title' | 'locale' | 'format'> {
  readonly data: readonly Row[];
  readonly row: RowName<Row>;
  readonly column: RowName<Row>;
  readonly value: RowAmount<Row>;
  readonly every?: number;
  readonly from?: number;
}

/** The longest number that stands in a cell. */
const LONGEST = 6;

/** The values of a matrix and everything that its forms need to draw them. */
export interface MatrixView {
  readonly matrix: Matrix;
  readonly texts: FigureTexts;
  readonly amounts: Amounts;
  /** The names that have room below the columns. */
  readonly labels: readonly PlacedLabel[];
  /** The color of a value. */
  readonly tint: (value: number | null) => number | undefined;
  /** A value as a part of the highest one. Nothing has no part. */
  readonly part: (value: number | null) => number;
  readonly style: ReturnType<typeof variables>;
}

/**
 * Read a matrix.
 *
 * @param amounts Whether the form has no mark for a value below zero.
 */
export function useMatrix<Row>(
  props: MatrixProps<Row>,
  { repeats, amounts }: { readonly repeats: boolean; readonly amounts: boolean },
): MatrixView {
  const { title, data, every } = props;
  const matrix = readMatrix(data, props, repeats);
  const { rows, columns, raw, values, replaced, highest } = matrix;
  const low = Number.isFinite(props.from) ? Number(props.from) : 0;
  useProblems(
    title,
    () => [
      unreadableText('value', raw.flat(), values.flat()),
      amounts && negativeText('value', values.flat()),
      replaced > 0 &&
      `Rows with the same row and the same column: ${replaced}. Only the last one of each shows. ` +
        'Add them up before you pass them.',
    ],
    [data, amounts],
  );
  const texts = useTexts(props);
  return {
    matrix,
    texts,
    amounts: amountsOf(texts, LONGEST),
    labels: namePlaces(
      columns.map(({ name, again }) => again ? '' : name),
      columns.map((_, i) => (i + 0.5) / columns.length),
      every,
      Math.min(longestOf(rows), 14) * 8 + 14,
    ),
    tint: (value) =>
      value === null || value < low || (amounts && highest <= 0)
        ? undefined
        : tintOf(value, low, highest),
    part: (value) => value === null || value <= 0 || highest <= 0 ? 0 : between(value, 0, highest),
    style: variables({ '--columns': columns.length, '--letters': longestOf(rows) }),
  };
}

/** A matrix as a table. The stylesheet turns it into cells, dots, bars, squares or a sheet. */
export function MatrixTable(
  { view, form, numbers, strong, id, blank, total }: {
    readonly view: MatrixView;
    readonly form: string;
    /** Writes the number into each cell. */
    readonly numbers: boolean;
    /** Whether a mark has the full color. */
    readonly strong: (row: number, column: number) => boolean;
    readonly id: string;
    readonly blank: boolean;
    /** The heading of the sums. Without it, the table has none. */
    readonly total?: string;
  },
): VNode {
  const { matrix: { rows, columns, raw, values, peak }, amounts, labels, tint, part } = view;
  const tinted = form === 'cells' || form === 'sheet';
  // Every name of an hour ends in the same zeros, and a narrow column has no room for them.
  const zeros = columns.every(({ name }) => /^\d\d?:00$/.test(name));
  const heads = columns.map(({ name }) => zeros ? name.slice(0, -3) : name);
  const sums = total === undefined ? undefined : {
    rows: values.map(totalOf),
    columns: columns.map((_, j) => totalOf(values.map((cells) => cells[j]))),
    all: totalOf(values.flat()),
  };
  const digits = Math.max(
    2,
    Math.min(longestOf(heads), 5),
    longestOf([...raw.flat(), ...sums?.columns ?? [], sums?.all].map(amounts.text)),
  );
  // A table with numbers can be wider than a phone. The keyboard must reach it then.
  const wide = numbers && !blank && columns.length * (digits * 7.5 + 11) > 180;
  return (
    <>
      <div
        data-part='scroll'
        tabIndex={wide ? 0 : undefined}
        role={wide ? 'region' : undefined}
        aria-labelledby={wide ? `${id}t` : undefined}
      >
        <table
          data-part='matrix'
          data-numbers={numbers || undefined}
          aria-hidden={!numbers || undefined}
          style={variables({ '--digits': numbers ? digits : undefined })}
        >
          {numbers && (
            <thead>
              <tr>
                <td />
                {heads.map((head, j) => (
                  <th key={columns[j].key} scope='col'>
                    <bdi>{head}</bdi>
                  </th>
                ))}
                {sums && <th scope='col'>{total}</th>}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((name, i) => (
              <tr key={name}>
                <th scope='row' data-peak={peak?.[0] === i || undefined}>
                  <bdi>{name}</bdi>
                </th>
                {values[i].map((value, j) => {
                  const size = part(value);
                  return (
                    <td
                      key={columns[j].key}
                      data-none={value === null || undefined}
                      data-tint={tinted ? tint(value) : undefined}
                      data-peak={peak?.[0] === i && peak[1] === j || undefined}
                      style={tinted ? undefined : variables({ '--part': size })}
                    >
                      {!tinted && size > 0 && (
                        <i
                          data-fill={form === 'bars' ? 'up' : undefined}
                          data-shape={form === 'bars' ? undefined : form}
                          data-dim={!strong(i, j) || undefined}
                        />
                      )}
                      {numbers && <span>{amounts.show(raw[i][j])}</span>}
                    </td>
                  );
                })}
                {sums && <td data-part='sum'>{amounts.show(sums.rows[i])}</td>}
              </tr>
            ))}
          </tbody>
          {sums && (
            <tfoot>
              <tr>
                <th scope='row'>{total}</th>
                {[...sums.columns, sums.all].map((sum, j) => (
                  <td key={j} data-part='sum'>{amounts.show(sum)}</td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!numbers && <Along labels={labels} />}
    </>
  );
}

/** Whether a drawing with numbers shows every digit. Otherwise the table below it does. */
export function hasAllDigits({ matrix, amounts }: MatrixView): boolean {
  return !matrix.raw.flat().some(amounts.isShort);
}

/** The complete values below a drawing that does not write them. */
export function MatrixValues(
  { view, id, messages, total }: {
    readonly view: MatrixView;
    readonly id: string;
    readonly messages: Pick<ChartMessages, 'name' | 'table' | 'missing'>;
    /** The heading of the sums. Without it, the table has none. */
    readonly total?: string;
  },
): VNode {
  const { matrix: { rows, columns, raw, values }, texts } = view;
  const line = (key: string, name: string, cells: readonly unknown[], sum: number | null) => ({
    key,
    name: <bdi>{name}</bdi>,
    cells: (total === undefined ? cells : [...cells, sum]).map(texts.full),
  });
  const lines = rows.map((name, i) => line(`0 ${name}`, name, raw[i], totalOf(values[i])));
  if (total !== undefined) {
    const sums = columns.map((_, j) => totalOf(values.map((cells) => cells[j])));
    lines.push(line('1', total, sums, totalOf(values.flat())));
  }
  return (
    <ValueDetails id={id} label={messages.table}>
      <ValueRows
        heads={[
          messages.name,
          ...columns.map(({ name }) => name),
          ...total === undefined ? [] : [total],
        ]}
        rows={lines}
        missing={messages.missing}
      />
    </ValueDetails>
  );
}
