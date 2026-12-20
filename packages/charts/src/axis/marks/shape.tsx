import type { ComponentChildren, VNode } from 'preact';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { linePath } from '../../model/path.ts';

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
  const { drawn: rows } = series;
  const x = rows.map((row) => model.at[row]);
  const y = rows.map((row) => values[row]);
  // Where two points share a pixel, a curve only adds bytes.
  const curve = rows.length < model.rows.length ? 'straight' : series.curve ?? 'smooth';
  const options = { curve, base };
  if (!series.props.open) return linePath(x, y, options);
  // The first and the last value stand in the middle of their steps, and the steps go further.
  const [from, to] = model.x;
  return linePath([from, ...x, to], [y[0], ...y, y[y.length - 1]], options);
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
  return (
    <>
      <svg class='ns-plot-clip' aria-hidden='true'>
        <clipPath id={id} clipPathUnits='objectBoundingBox'>
          <path d={outline(model, series, base)} data-path={series.key} data-base={base} />
        </clipPath>
      </svg>
      <i data-part={part} style={{ clipPath: `url(#${id})` }}>{children}</i>
    </>
  );
}

/** The points of an outline without a neighbour. Each one is a line of almost no length. */
export function points(path: string): string {
  return path.match(/M[^A-Z]*h\.01/g)?.join('') ?? '';
}

/** The line of a series. It keeps its width at every size of the chart. */
export function stroke(model: ChartModel, series: Series): VNode {
  const line = outline(model, series);
  const path = (d: string, alone?: true) => (
    <path d={d} data-path={series.key} data-alone={alone} vector-effect='non-scaling-stroke' />
  );
  const single = points(line);
  return (
    <svg data-part='line' viewBox='0 0 1000 1000' preserveAspectRatio='none' aria-hidden='true'>
      {path(line)}
      {single && path(single, true)}
    </svg>
  );
}
