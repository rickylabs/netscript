import type { LooseRow } from '../../src/domain/rows.ts';
import { type ChartModel, chartModel, type ModelOptions } from '../../src/model/chart-model.ts';
import type { ModelMark } from '../../src/model/series.ts';

/** The rows of a test. The model reads every column without a type, so a test may pass any value. */
export function rowsOf(rows: readonly object[]): readonly LooseRow[] {
  return rows as readonly LooseRow[];
}

/** One mark, as the chart reads it from its children. */
export function mark(kind: string, props: object = {}, marks?: readonly ModelMark[]): ModelMark {
  return { kind, props, marks };
}

/** A line of the column `invitations`. */
export const LINE: ModelMark = mark('line', { y: 'invitations', label: 'Sent' });
/** A bar for each value of the column `invitations`. */
export const BAR: ModelMark = mark('bar', { y: 'invitations', label: 'Sent' });

/** A model of rows with the columns `day` and `invitations`. */
export function model(
  rows: readonly object[],
  marks: readonly ModelMark[] = [LINE],
  options: Partial<ModelOptions> = {},
  hidden?: ReadonlySet<string>,
): ChartModel {
  return chartModel({ data: rowsOf(rows), x: 'day', ...options }, marks, hidden);
}

/** Rows with one value for each day from a moment on. */
export function days(
  start: string,
  values: readonly unknown[],
): { day: Date; invitations: unknown }[] {
  return values.map((invitations, i) => ({
    day: new Date(Date.parse(start) + i * 86_400_000),
    invitations,
  }));
}
