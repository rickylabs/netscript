import { type AxisMessages, fill } from '../domain/messages.ts';
import type { ReadoutPoint, ReadoutRow } from '../domain/root.ts';
import { type LooseRow, readAmount, readColumn, readNumber } from '../domain/rows.ts';
import { changeText, DASH } from './axes/texts.ts';
import type { ChartModel, Series } from './chart-model.ts';

/** A column of the table, the readout and the legend. */
export interface Column extends Pick<ReadoutRow, 'label' | 'tone' | 'kind'> {
  readonly key: string;
  /** The column of the data. A total has none. */
  readonly y?: string;
  /** Nothing for the earlier values at the bars of a series, and for a measure under the axis. */
  readonly series?: Series;
  /** The legend leaves out a total, and a measure under the axis, which has its name there. */
  readonly unkeyed?: boolean;
  /** The value at a row, as the data has it. */
  read(row: number): unknown;
}

/**
 * Everything that the drawing shows: the series with the quiet ones at the end, the total of each
 * stack, earlier values at bars and measures under the axis.
 */
export function columnsOf(
  { rows, strips }: ChartModel,
  series: readonly Series[],
  { total }: AxisMessages,
): readonly Column[] {
  const quiet = ({ tone }: Series) => Number(tone === 'quiet');
  const listed = series.filter(({ props }) => props.listed !== false)
    .sort((a, b) => quiet(a) - quiet(b));
  const column = (y: string) => ({ y, read: (row: number) => readColumn(rows[row], y) });
  return [
    ...listed.flatMap((own, i): Column[] => {
      const { key, label, tone, kind, stack } = own;
      const part = { key, label, tone, kind, series: own, ...column(own.props.y) };
      const parts = series.filter((item) => stack && item.stack === stack);
      if (parts.length < 2 || listed[i + 1]?.stack === stack) return [part];
      const read = (row: number) => stackSum(parts, row);
      return [part, { key: `${key} total`, label: total, tone: '', kind: '', unkeyed: true, read }];
    }),
    ...listed.flatMap(({ key, props: { before } }): Column[] =>
      before
        ? [{
          key: `${key} before`,
          label: before.label,
          tone: 'ink',
          kind: 'line',
          ...column(before.y),
        }]
        : []
    ),
    ...strips.map(({ label, y }): Column => (
      { key: `${y} below`, label, tone: '1', kind: 'bar', unkeyed: true, ...column(y) }
    )),
  ];
}

/** The sum of a stack at one row, or null when none of its parts has a value. */
export function stackSum(stack: readonly Series[], row: number): number | null {
  return stack.reduce<number | null>((sum, { values }) => {
    const value = values[row] ?? null;
    return value === null ? sum : (sum ?? 0) + value;
  }, null);
}

/** The value of the first series at a row, or the sum of its stack, as text. */
export function leadText({ lead, rows, full }: ChartModel, row: number): string {
  return full(lead.length === 1 ? readColumn(rows[row], lead[0].props.y) : stackSum(lead, row));
}

/**
 * What the readout shows at a row.
 *
 * @param pin The pinned row, or -1. Another row than `row` means that a reader compares two of them.
 */
export function pointAt(
  model: ChartModel,
  messages: AxisMessages,
  locale: string,
  row: number,
  pin: number,
): ReadoutPoint<LooseRow> {
  const since = pin >= 0 && pin !== row ? pin : undefined;
  const { series } = model;
  // The first bar of a stack is at the bottom, so the last one comes first in a list.
  const order = series.some(({ stack }) => stack) ? series.toReversed() : series;
  const columns = columnsOf(model, order.filter(({ off }) => !off), messages);
  return {
    row: model.rows[row],
    label: model.label(row),
    pinned: pin >= 0,
    since: since === undefined ? since : { row: model.rows[since], label: model.label(since, row) },
    rows: columns.map(({ label, tone, kind, read }) => ({
      label,
      tone,
      kind,
      text: model.full(read(row)),
      change: since === undefined
        ? since
        : changeText(readNumber(read(since)), readNumber(read(row)), locale),
    })),
  };
}

/** The readout as a sentence for a screen reader. */
export function pointText(point: ReadoutPoint<LooseRow>, messages: AxisMessages): string {
  const values = point.rows.map(({ label, text, change }) => {
    const value = `${label} ${text === DASH ? messages.missing : text}`;
    return change && point.since
      ? `${value}, ${fill(messages.changeOf, { change, date: point.since.label })}`
      : value;
  });
  return `${point.label}: ${values.join('; ')}`;
}

/** The number in the heading, from the visible rows. */
export function totalOf(
  model: ChartModel,
  { y, of, versus, label }: {
    readonly y?: string;
    readonly of?: 'sum' | 'last';
    readonly versus?: string;
    readonly label?: string;
  },
  locale: string,
): { readonly value: number; readonly change?: string; readonly label?: string } {
  const [first, last] = model.shown;
  const from = of === 'last' ? last : first;
  const add = (values: readonly (number | null)[]) =>
    values.slice(from, last + 1).reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const column = (name: string) => model.rows.map((row) => readAmount(row, name));
  const value = y === undefined
    ? model.series.filter((series) => !series.off)
      .reduce((sum, series) => sum + add(series.values), 0)
    : add(column(y));
  const change = versus === undefined ? undefined : changeText(add(column(versus)), value, locale);
  return { value, change, label };
}
