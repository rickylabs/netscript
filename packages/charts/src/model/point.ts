import { type ChartMessages, fill } from '../domain/messages.ts';
import type { ReadoutPoint, ReadoutRow } from '../domain/root.ts';
import { type LooseRow, readColumn, readNumber } from '../domain/rows.ts';
import { changeText, DASH } from './axes/texts.ts';
import type { ChartModel, Series } from './chart-model.ts';

/** A column of the table and the readout. */
export interface Column {
  readonly key: string;
  readonly label: string;
  readonly source: readonly unknown[];
}

/** The series that have a name, with the quiet ones at the end. */
export function listedSeries({ series }: ChartModel): readonly Series[] {
  const listed = series.filter(({ props }) => props.listed !== false);
  const quiet = (item: Series) => item.tone === 'quiet';
  return [...listed.filter((item) => !quiet(item)), ...listed.filter(quiet)];
}

/** Everything that the drawing shows: the series, and the earlier values at their bars. */
export function columnsOf({ rows }: ChartModel, series: readonly Series[]): readonly Column[] {
  const earlier = series.flatMap(({ key, props: { before } }) =>
    before
      ? [{
        key: `${key} before`,
        label: before.label,
        source: rows.map((row) => readColumn(row, before.y)),
      }]
      : []
  );
  return [...series, ...earlier];
}

/** The sum of a stack at one row. */
function stackSum(stack: readonly Series[], row: number): number {
  return stack.reduce((sum, { values }) => sum + (values[row] ?? 0), 0);
}

/**
 * What the readout shows at a row.
 *
 * @param pin The pinned row, or -1. Another row than `row` means that a reader compares two of them.
 */
export function pointAt(
  model: ChartModel,
  messages: ChartMessages,
  locale: string,
  row: number,
  pin: number,
): ReadoutPoint<LooseRow> {
  const since = pin >= 0 && pin !== row ? pin : undefined;
  const listed = listedSeries(model);
  // The first bar of a stack is at the bottom, so the last one comes first in a list.
  const order = model.series.some((series) => series.stacked) ? [...listed].reverse() : listed;
  const shown = order.filter((series) => !series.off);
  const rows: ReadoutRow[] = shown.map(({ label, tone, kind, source, values }) => ({
    label,
    tone,
    kind,
    text: model.full(source[row]),
    change: since === undefined ? undefined : changeText(values[since], values[row], locale),
  }));
  for (const { props: { before } } of shown) {
    if (!before) continue;
    const text = model.full(readColumn(model.rows[row], before.y));
    rows.push({ label: before.label, tone: 'quiet', kind: 'line', text });
  }
  const stack = model.series.filter((series) => series.stacked && !series.off);
  if (stack.length > 1) {
    const now = stackSum(stack, row);
    rows.push({
      label: messages.total,
      tone: '',
      kind: '',
      text: model.full(now),
      change: since === undefined ? undefined : changeText(stackSum(stack, since), now, locale),
    });
  }
  return {
    row: model.rows[row],
    label: model.label(row),
    pinned: pin >= 0,
    since: since === undefined
      ? undefined
      : { row: model.rows[since], label: model.label(since, row) },
    rows,
  };
}

/** The readout as a sentence for a screen reader. */
export function pointText(point: ReadoutPoint<LooseRow>, messages: ChartMessages): string {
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
  const column = (name: string) => model.rows.map((row) => readNumber(readColumn(row, name)));
  const value = y === undefined
    ? model.series.filter((series) => !series.off)
      .reduce((sum, series) => sum + add(series.values), 0)
    : add(column(y));
  const change = versus === undefined ? undefined : changeText(add(column(versus)), value, locale);
  return { value, change, label };
}
