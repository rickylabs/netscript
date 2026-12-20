import type { VNode } from 'preact';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { variables } from '../../runtime/style.ts';
import { bars } from './bars.tsx';
import { Shape, stroke } from './shape.tsx';

/** The fill and the line of a series. */
function outlines(model: ChartModel, series: Series, id: string): VNode {
  const { base, split, kind, props: { middle } } = series;
  return (
    <>
      {kind === 'area' && (
        <Shape model={model} series={series} id={id} base={base} part='area'>
          {split &&
            ['over', 'below'].map((half) => (
              <b key={half} data-half={half} style={variables({ '--v': base })} />
            ))}
          {middle && (
            <b
              data-part='middle'
              style={variables({ '--u0': model.toX(middle[0]), '--u1': model.toX(middle[1]) })}
            />
          )}
        </Shape>
      )}
      {stroke(model, series)}
    </>
  );
}

/** Bars, a line or an area. */
export function seriesMark(model: ChartModel, series: Series, id: string): VNode {
  if (series.kind === 'bar') return bars(model, series);
  const { mirror, dash } = series.props;
  return (
    <div
      key={series.key}
      data-part='series'
      data-kind={series.kind}
      data-tone={series.tone}
      data-dash={dash || undefined}
      data-off={series.off || undefined}
      data-split={series.split || undefined}
      data-mirror={mirror || undefined}
    >
      {mirror
        ? ['a', 'b'].map((side) => <div key={side}>{outlines(model, series, id + side)}</div>)
        : outlines(model, series, id)}
    </div>
  );
}
