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
  /** Nothing for the earlier values at the bars of a series, and for a measure under the axis. */
  readonly series?: Series;
  /** A measure under the axis has its name there, so the legend leaves it out. */
  readonly below?: boolean;
}

/** The series that have a name, with the quiet ones at the end. */
function listedSeries({ series }: ChartModel): readonly Series[] {
  const listed = series.filter(({ props }) => props.listed !== false);
  const quiet = (item: Series) => item.tone === 'quiet';
  return [...listed.filter((item) => !quiet(item)), ...listed.filter(quiet)];
}

/** The earlier values at the bars of some series, and the measures under the axis. */
function otherColumns(series: readonly Series[], { strips }: ChartModel): readonly Column[] {
  return [
    ...series.flatMap(({ key, props: { before } }): Column[] =>
      before ? [{ ...before, key: `${key} before`, tone: 'ink', kind: 'line' }] : []
    ),
    ...strips.map(({ label, y }): Column => (
      { key: `${y} below`, label, y, tone: '1', kind: 'bar', below: true }
    )),
  ];
}

/** Everything that the drawing shows: the series, earlier values and measures under the axis. */
export function columnsOf(model: ChartModel): readonly Column[] {
  const listed = listedSeries(model);
  return [
    ...listed.map((series) => ({ ...series, y: series.props.y, series })),
    ...otherColumns(listed, model),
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
  const line = (
    { label, tone, kind }: Pick<ReadoutRow, 'label' | 'tone' | 'kind'>,
    read: (row: number) => unknown,
  ): ReadoutRow => ({
    label,
    tone,
    kind,
    text: model.full(read(row)),
    change: since === undefined
      ? since
      : changeText(readNumber(read(since)), readNumber(read(row)), locale),
  });
  const column = (y: string) => (at: number) => readColumn(model.rows[at], y);
  const listed = listedSeries(model).filter(({ off }) => !off);
  // The first bar of a stack is at the bottom, so the last one comes first in a list.
  const order = listed.some(({ stack }) => stack) ? listed.toReversed() : listed;
  const rows = order.flatMap((series, i) => {
    const own = line(series, column(series.props.y));
    const parts = stackOf(model.series, series);
    if (parts.length < 2 || order[i + 1]?.stack === series.stack) return [own];
    const total = { label: messages.total, tone: '', kind: '' } as const;
    return [own, line(total, (at) => stackSum(parts, at))];
  });
  return {
    row: model.rows[row],
    label: model.label(row),
    pinned: pin >= 0,
    since: since === undefined ? since : { row: model.rows[since], label: model.label(since, row) },
    rows: [...rows, ...otherColumns(listed, model).map((other) => line(other, column(other.y)))],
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
