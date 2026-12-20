import { Fragment, type VNode } from 'preact';
import { type LooseRow, readAmount } from '../../domain/rows.ts';
import { roomFor } from '../../model/axes/ticks.ts';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { stackSum } from '../../model/point.ts';
import { endsStack, highest } from '../../model/reading.ts';
import { stackOf } from '../../model/series.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import { Marked } from '../parts/marked.tsx';

/** The bars that a chart keeps strong. The other ones become quiet. */
function isStrong(model: ChartModel, { props: { focus } }: Series, row: number): boolean {
  if (focus === undefined) return true;
  if (focus === 'peak') return row === model.peak;
  return focus === 'last' ? row === model.shown[1] : focus(model.rows[row]);
}

interface DotsProps {
  readonly model: ChartModel;
  readonly series: Series;
  readonly row: number;
  readonly strong: boolean;
  /** How many one dot stands for. */
  readonly unit: number;
  /** The highest value and the narrowest row. Both decide the size of every dot. */
  readonly most: number;
  readonly narrow: number;
}

/** Columns of two dots. */
function Dots({ model, series, row, strong, unit, most, narrow }: DotsProps): VNode {
  const count = Math.max(0, Math.round((series.values[row] ?? 0) / unit));
  const style = rowStyle(model, row, {
    '--full': Math.floor(count / 2),
    '--left': count % 2,
    '--most': Math.max(1, Math.ceil(most / unit / 2)),
    '--narrow': narrow,
  });
  return (
    <i data-part='units' data-row={row} data-dim={!strong || undefined} style={style}>
      <b data-fill='units' />
      <b data-fill='units' />
    </i>
  );
}

function Bar({ model, series, row, strong }: {
  readonly model: ChartModel;
  readonly series: Series;
  readonly row: number;
  readonly strong: boolean;
}): VNode {
  const low = series.low[row];
  const high = series.high[row] ?? low;
  const { split } = series.props;
  const level = split === undefined ? NaN : model.toY(split);
  const style = rowStyle(model, row, {
    '--l': low,
    '--h': high,
    '--i': Math.max(0, row - model.shown[0]),
    '--cut': (high - level) / (high - low || 1),
  });
  return (
    <i
      data-part='bar'
      data-bar={series.key}
      data-row={row}
      data-fill={high < low ? 'down' : 'up'}
      data-top={endsStack(model, series, row) || undefined}
      data-dim={!strong || undefined}
      data-cut={level > low && level < high || undefined}
      style={style}
    />
  );
}

/** A short line at the value that the same thing had before. */
function Earlier({ model, series, row, source }: {
  readonly model: ChartModel;
  readonly series: Series;
  readonly row: number;
  readonly source: LooseRow;
}): VNode | null {
  const { before } = series.props;
  const value = before ? readAmount(source, before.y) : null;
  if (value === null || Number.isNaN(model.toY(value))) return null;
  return <i data-part='was' style={rowStyle(model, row, { '--v': model.toY(value) })} />;
}

/** The value that stands at a bar. The last bar of a stack has the sum of the stack. */
function namedValue(model: ChartModel, series: Series, row: number): number | null {
  if (series.off || series.high[row] === null) return null;
  if (!series.stack) return series.values[row];
  return endsStack(model, series, row) ? stackSum(stackOf(model.series, series), row) : null;
}

/** The values at the bars, where the chart is wide enough for all of them. */
function Values({ model, series }: Pick<DotsProps, 'model' | 'series'>): VNode | null {
  const [first, last] = model.shown;
  const { slot, props } = series;
  if (props.values === 'peak') {
    const value = model.lead.includes(series) ? namedValue(model, series, model.peak) : null;
    return value === null
      ? null
      : <Marked model={model} row={model.peak} above={0}>{model.short(value)}</Marked>;
  }
  const named = model.keys.flatMap((key, row) => {
    const value = row < first || row > last ? null : namedValue(model, series, row);
    return value === null ? [] : [{ key, row, value, text: model.short(value) }];
  });
  const longest = highest(named.map(({ text }) => text.length));
  // The bars of a group stand closer, and they are 3rem wide at most.
  const room = slot && longest > 6
    ? undefined
    : roomFor((model.x[1] - model.x[0]) / narrowest(model) * (slot ? slot[1] * 1.3 : 1), longest);
  return room === undefined ? null : (
    <>
      {named.map(({ key, row, value, text }) => (
        <span
          key={key}
          data-part='label'
          data-min={room}
          data-above={model.mixed || undefined}
          data-down={value < 0 || undefined}
          style={rowStyle(model, row, { '--v': series.high[row] ?? undefined })}
        >
          {text}
        </span>
      ))}
    </>
  );
}

/** The width of the narrowest row. */
function narrowest({ from, to }: ChartModel): number {
  return -highest(to.map((end, row) => from[row] - end), -Infinity);
}

/** One row of bars. */
export function Bars(
  { model, series }: { readonly model: ChartModel; readonly series: Series },
): VNode {
  const { props: { track, shape, values, units }, slot } = series;
  const most = units ? highest(series.values) : 0;
  const narrow = units ? narrowest(model) : 0;
  const place = slot ? { '--slot': slot[0] - (slot[1] - 1) / 2, '--of': slot[1] } : {};
  return (
    <div
      data-part='series'
      data-kind='bar'
      data-tone={series.tone}
      data-off={series.off && !series.stack || undefined}
      data-shape={shape}
      style={variables(place)}
    >
      {model.keys.map((key, row) => {
        const strong = isStrong(model, series, row);
        return (
          <Fragment key={key}>
            {track && <i data-part='track' style={rowStyle(model, row)} />}
            {units
              ? <Dots {...{ model, series, row, strong, most, narrow }} unit={units} />
              : <Bar {...{ model, series, row, strong }} />}
            <Earlier {...{ model, series, row }} source={model.rows[row]} />
          </Fragment>
        );
      })}
      {values && <Values model={model} series={series} />}
    </div>
  );
}
