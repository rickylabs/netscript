import { type AxisMessages, fill } from '../domain/messages.ts';
import type { ReadoutPoint, ReadoutRow } from '../domain/root.ts';
import { type LooseRow, readAmount, readColumn, readNumber } from '../domain/rows.ts';
import { changeText, DASH } from './axes/texts.ts';
import type { ChartModel, Series } from './chart-model.ts';
import { stackOf } from './series.ts';

/** A column of the table, the readout and the legend. */
export interface Column {
  readonly key: string;
  readonly label: string;
  readonly tone: string;
  readonly kind: Series['kind'];
  /** The column of the data. */
  readonly y: string;
  /** Nothing for the earlier values at the bars of a series. */
  readonly series?: Series;
}

/** The series that have a name, with the quiet ones at the end. */
export function listedSeries({ series }: ChartModel): readonly Series[] {
  const listed = series.filter(({ props }) => props.listed !== false);
  const quiet = (item: Series) => item.tone === 'quiet';
  return [...listed.filter((item) => !quiet(item)), ...listed.filter(quiet)];
}

/** Everything that the drawing shows: the series, and the earlier values at their bars. */
export function columnsOf(listed: readonly Series[]): readonly Column[] {
  return [
    ...listed.map((series) => ({ ...series, y: series.props.y, series })),
    ...listed.flatMap(({ key, props: { before } }): Column[] =>
      before ? [{ ...before, key: `${key} before`, tone: 'quiet', kind: 'line' }] : []
    ),
  ];
}

/** The sum of a stack at one row. */
export function stackSum(stack: readonly Series[], row: number): number {
  return stack.reduce((sum, { values }) => sum + (values[row] ?? 0), 0);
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
  const listed = listedSeries(model);
  // The first bar of a stack is at the bottom, so the last one comes first in a list.
  const order = model.series.some((series) => series.stacked) ? listed.toReversed() : listed;
  const read = (at: number, y: string) => readColumn(model.rows[at], y);
  const change = (before: unknown, now: unknown) =>
    changeText(readNumber(before), readNumber(now), locale);
  const rows: ReadoutRow[] = columnsOf(order.filter((series) => !series.off))
    .map(({ label, tone, kind, y }) => ({
      label,
      tone,
      kind,
      text: model.full(read(row, y)),
      change: since === undefined ? since : change(read(since, y), read(row, y)),
    }));
  const stack = stackOf(model.series);
  if (stack.length > 1) {
    const now = stackSum(stack, row);
    rows.push({
      label: messages.total,
      tone: '',
      kind: '',
      text: model.full(now),
      change: since === undefined ? since : change(stackSum(stack, since), now),
    });
  }
  return {
    row: model.rows[row],
    label: model.label(row),
    pinned: pin >= 0,
    since: since === undefined ? since : { row: model.rows[since], label: model.label(since, row) },
    rows,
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
