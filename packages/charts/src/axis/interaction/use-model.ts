import { useMemo, useRef } from 'preact/hooks';
import type { RootProps } from '../../domain/root.ts';
import type { LooseRow, Position } from '../../domain/rows.ts';
import { type AxisUnits, type ChartModel, chartModel } from '../../model/chart-model.ts';
import type { HeldMark } from '../create-mark.ts';

/** A part of the horizontal axis. */
export type View = readonly [from: Position, to: Position];

const functions = new WeakMap<object, number>();
let functionCount = 0;

/** The marks as text, so a render with the same marks keeps the model. A function has a number. */
function signature(value: unknown): string {
  return JSON.stringify(value, (name, part) => {
    if (name === 'draw') return undefined;
    if (typeof part !== 'function') return part;
    const known = functions.get(part) ?? ++functionCount;
    functions.set(part, known);
    return `function ${known}`;
  });
}

/** The view as text, so an equal one is not a change. */
export const viewKey = (view: View | undefined): string | undefined =>
  view?.map((end) => String(Number(end) || end)).join();

/** Compute the model again only when something changes that it depends on. */
export function useModel(
  props: RootProps<LooseRow>,
  marks: readonly HeldMark[],
  hidden: ReadonlySet<string>,
): ChartModel {
  const units = useRef<AxisUnits | undefined>(undefined);
  const { data, children: _, ...rest } = props;
  const series = marks.map(({ kind, props, marks }) => ({ kind, props: plain(props), marks }));
  const { x, live, scale, zero, curve, timeZone, locale, format, xFormat, name } = rest;
  const options = [x, live, scale, zero, curve, timeZone, locale, format, xFormat, name];
  return useMemo(() => {
    const model = chartModel(props, marks, hidden, units.current);
    units.current = model.units;
    return model;
  }, [data, hidden, viewKey(props.view), signature(options), signature(series)]);
}

/** The children of a mark are content, which does not change the axes. */
function plain(props: object): object {
  return { ...props, children: undefined };
}
