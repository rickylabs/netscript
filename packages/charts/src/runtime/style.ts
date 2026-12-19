import type { MarkStyle } from '../domain/content.ts';
import type { ChartModel } from '../model/chart-model.ts';
import { round } from '../model/path.ts';

type Variables = Readonly<Record<`--${string}`, number | undefined>>;

/** Write numbers as variables of the stylesheets. A style never contains a text of the data. */
export function variables(values: Variables): MarkStyle {
  const style: Record<string, number> = {};
  for (const [name, value] of Object.entries(values)) {
    // A position outside of the axis has no number, and the mark keeps its place in the document.
    if (value !== undefined && Number.isFinite(value)) style[name] = round(value);
  }
  return style;
}

/** The start, the middle and the end of a row, and what else its mark needs. */
export function rowStyle(
  { at, from, to }: ChartModel,
  row: number,
  more?: Variables,
): MarkStyle {
  return variables({ '--u': at[row], '--u0': from[row], '--u1': to[row], ...more });
}
