import { useMemo, useRef } from 'preact/hooks';
import type { RootProps } from '../../domain/root.ts';
import type { LooseRow, Position } from '../../domain/rows.ts';
import { type AxisUnits, type ChartModel, chartModel } from '../../model/chart-model.ts';
import type { HeldMark } from '../create-mark.ts';

/** A part of the horizontal axis. */
export type View = readonly [from: Position, to: Position];

const functions = new WeakMap<object, number>();
let functionCount = 0;

/** Values as text, so a render with the same ones keeps the model. A function has a number. */
function signature(values: readonly unknown[]): string {
  return JSON.stringify(values, (name, part) => {
    // The children of a mark are content, which does not change the axes.
    if (name === 'draw' || name === 'children') return undefined;
    if (typeof part !== 'function') return part;
    const known = functions.get(part) ?? ++functionCount;
    functions.set(part, known);
    return `function ${known}`;
  });
}

/** Compute the model again only when something changes that it depends on. */
export function useModel(
  props: RootProps<LooseRow>,
  marks: readonly HeldMark[],
  hidden: ReadonlySet<string>,
): ChartModel {
  const units = useRef<AxisUnits | undefined>(undefined);
  const { data, x, view, live, scale, zero, curve, timeZone, locale, format, xFormat, name } =
    props;
  const options = [x, view, live, scale, zero, curve, timeZone, locale, format, xFormat, name];
  return useMemo(() => {
    const model = chartModel(props, marks, hidden, units.current);
    units.current = model.units;
    return model;
  }, [data, hidden, signature([options, marks])]);
}
