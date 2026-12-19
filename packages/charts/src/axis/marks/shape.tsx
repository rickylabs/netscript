import type { ComponentChildren, VNode } from 'preact';
import { useMemo } from 'preact/hooks';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { linePath, reduceSeries } from '../../model/path.ts';

const reduced = new WeakMap<Series, readonly number[]>();

/** The rows that a line is drawn from. A movement reads them for each frame. */
function drawnRows(series: Series): readonly number[] {
  let rows = reduced.get(series);
  if (!rows) {
    rows = reduceSeries(series.high);
    reduced.set(series, rows);
  }
  return rows;
}

/**
 * The outline of a series as a path.
 *
 * @param base Closes the path at this height, so it can be filled.
 * @param values The present heights while the series moves.
 */
export function outline(
  model: ChartModel,
  series: Series,
  base?: number,
  values: readonly (number | null)[] = series.high,
): string {
  const rows = drawnRows(series);
  const x = rows.map((row) => model.at[row]);
  const y = rows.map((row) => values[row]);
  if (series.props.open && y.length) {
    x.unshift(model.x[0]);
    y.unshift((y[0] ?? 0) * 0.45);
    x.push(model.x[1]);
    y.push((y[y.length - 1] ?? 0) * 0.8);
  }
  // Where two points share a pixel, a curve only adds bytes.
  const curve = rows.length < model.rows.length ? 'straight' : series.curve ?? 'smooth';
  return linePath(x, y, { curve, base });
}

interface ShapeProps {
  readonly model: ChartModel;
  readonly series: Series;
  readonly id: string;
  readonly base: number;
  readonly part: string;
  readonly children?: ComponentChildren;
}

/** An element in the shape of a series. Its fill is CSS, so a theme can use any background. */
export function Shape({ model, series, id, base, part, children }: ShapeProps): VNode {
  const path = useMemo(() => outline(model, series, base), [model, series, base]);
  return (
    <>
      <svg class='ns-plot-clip' aria-hidden='true'>
        <clipPath id={id} clipPathUnits='objectBoundingBox'>
          <path d={path} data-path={series.key} data-base={base} />
        </clipPath>
      </svg>
      <i data-part={part} style={{ clipPath: `url(#${id})` }}>{children}</i>
    </>
  );
}

/** The line of a series. It keeps its width at every size of the chart. */
export function Stroke({ model, series }: Pick<ShapeProps, 'model' | 'series'>): VNode {
  const path = useMemo(() => outline(model, series), [model, series]);
  return (
    <svg data-part='line' viewBox='0 0 1000 1000' preserveAspectRatio='none' aria-hidden='true'>
      <path d={path} data-path={series.key} vector-effect='non-scaling-stroke' />
    </svg>
  );
}
