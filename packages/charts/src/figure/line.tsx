import type { VNode } from 'preact';
import type { Curve } from '../domain/questions.ts';
import { linePath } from '../model/path.ts';
import { variables } from '../runtime/style.ts';

type Values = readonly (number | null)[];

/** A small line with a dot at its last value. */
export function Line({ values, before = [], curve, area }: {
  readonly values: Values;
  readonly before?: Values;
  readonly curve: Curve;
  readonly area: boolean;
}): VNode {
  const known = [...values, ...before].filter((value) => value !== null);
  const high = Math.max(...known);
  // The line shows how the values move, so its scale starts below the lowest one.
  const low = Math.min(...known) * 1.18 - high * 0.18;
  // Equal values lie in the middle.
  const place = (value: number) => high > low ? (value - low) / (high - low) : 0.5;
  const along = (list: Values) => list.map((_, i) => list.length > 1 ? i / (list.length - 1) : 0.5);
  const path = (list: Values, base?: number) =>
    linePath(along(list), list.map((value) => value === null ? null : place(value)), {
      curve,
      base,
    });
  const last = values.findLastIndex((value) => value !== null);
  return (
    <>
      <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none' aria-hidden='true'>
        {before.length > 0 && (
          <path data-part='before' d={path(before)} vector-effect='non-scaling-stroke' />
        )}
        {area && <path data-part='under' d={path(values, 0)} />}
        <path d={path(values)} vector-effect='non-scaling-stroke' />
      </svg>
      {last >= 0 && (
        <i
          data-part='dot'
          style={variables({ '--x': along(values)[last], '--y': place(Number(values[last])) })}
        />
      )}
    </>
  );
}
