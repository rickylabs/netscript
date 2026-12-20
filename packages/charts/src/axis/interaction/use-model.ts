import { useMemo, useRef } from 'preact/hooks';
import type { RootProps } from '../../domain/root.ts';
import type { LooseRow, Position } from '../../domain/rows.ts';
import { type AxisUnits, type ChartModel, chartModel } from '../../model/chart-model.ts';
import type { ModelMark } from '../../model/series.ts';

/** A part of the horizontal axis. */
export type View = readonly [from: Position, to: Position];

const functions = new WeakMap<object, number>();
let functionCount = 0;

/** What a mark gives to the axes, without its content. A mark of an app gives nothing. */
function described({ kind, props, marks }: ModelMark): unknown {
  if (kind === 'own') return kind;
  const { children: _, ...values } = props as { readonly children?: unknown };
  return [kind, values, marks?.map(described)];
}

/** Values as text, so a render with the same ones keeps the model. A function has a number. */
function signature(values: readonly unknown[]): string {
  return JSON.stringify(values, (_, part) => {
    if (typeof part !== 'function') return part;
    const known = functions.get(part) ?? ++functionCount;
    functions.set(part, known);
    return `function ${known}`;
  });
}

/** Compute the model again only when something changes that it depends on. */
export function useModel(
  props: RootProps<LooseRow>,
  marks: readonly ModelMark[],
  hidden: ReadonlySet<string>,
): ChartModel {
  const units = useRef<AxisUnits | undefined>(undefined);
  const { data, x, xTo, view, live, scale, zero, curve, timeZone, locale, format, xFormat, name } =
    props;
  const options = [x, xTo, view, live, scale, zero, curve, timeZone, locale, format, xFormat, name];
  // A pointer renders the chart often, with the same objects each time.
  const text = useMemo(() => signature([options, marks.map(described)]), [...options, marks]);
  return useMemo(() => {
    const model = chartModel(props, marks, hidden, units.current);
    units.current = model.units;
    return model;
  }, [data, hidden, text]);
}
