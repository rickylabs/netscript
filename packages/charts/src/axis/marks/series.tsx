import type { VNode } from 'preact';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { variables } from '../../runtime/style.ts';
import { Bars } from './bars.tsx';
import { Shape, Stroke } from './shape.tsx';

interface SeriesMarkProps {
  readonly model: ChartModel;
  readonly series: Series;
  readonly id: string;
}

/** The fill and the line of a series. */
function Outline({ model, series, id }: SeriesMarkProps): VNode {
  const { base, split, kind, props: { middle } } = series;
  const level = variables({ '--v': base });
  return (
    <>
      {kind === 'area' && (
        <Shape model={model} series={series} id={id} base={base} part='area'>
          {split && <b data-half='over' style={level} />}
          {split && <b data-half='below' style={level} />}
          {middle && (
            <b
              data-part='middle'
              style={variables({ '--u0': model.toX(middle[0]), '--u1': model.toX(middle[1]) })}
            />
          )}
        </Shape>
      )}
      <Stroke model={model} series={series} />
    </>
  );
}

/** Bars, a line or an area. */
export function SeriesMark(props: SeriesMarkProps): VNode {
  const { series, id } = props;
  if (series.kind === 'bar') return <Bars {...props} />;
  const { mirror } = series.props;
  return (
    <div
      data-part='series'
      data-kind={series.kind}
      data-tone={series.tone}
      data-dash={series.props.dash || undefined}
      data-off={series.off || undefined}
      data-split={series.split || undefined}
      data-mirror={mirror || undefined}
    >
      {mirror
        ? [0, 1].map((side) => (
          <div key={side}>
            <Outline {...props} id={`${id}m${side}`} />
          </div>
        ))
        : <Outline {...props} />}
    </div>
  );
}
