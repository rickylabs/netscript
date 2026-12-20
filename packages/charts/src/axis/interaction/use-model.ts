import { useMemo, useRef } from 'preact/hooks';
import type { Position } from '../../domain/rows.ts';
import {
  type AxisUnits,
  type ChartModel,
  chartModel,
  type ModelOptions,
} from '../../model/chart-model.ts';
import type { ModelMark } from '../../model/series.ts';

/** A part of the horizontal axis. */
export type View = readonly [from: Position, to: Position];

/**
 * Compute the model when the app renders the chart, and when its own state changes it. A model with
 * the same values as the one before moves nothing.
 *
 * @param props The properties as the app passed them. They are the same when only the chart renders.
 * @param own What the settings and the reader put in place of some properties.
 */
export function useModel(
  props: ModelOptions,
  own: Required<Pick<ModelOptions, 'curve' | 'locale'>> & Pick<ModelOptions, 'view' | 'timeZone'>,
  marks: readonly ModelMark[],
  hidden: ReadonlySet<string>,
): ChartModel {
  const units = useRef<AxisUnits | undefined>(undefined);
  return useMemo(() => {
    const model = chartModel({ ...props, ...own }, marks, hidden, units.current);
    units.current = model.units;
    return model;
  }, [props, ...Object.values(own), hidden]);
}
