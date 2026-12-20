import { Fragment, type VNode } from 'preact';
import { readAmount } from '../../domain/rows.ts';
import { roomFor } from '../../model/axes/ticks.ts';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { stackSum } from '../../model/point.ts';
import { endsStack, highest } from '../../model/reading.ts';
import { stackOf } from '../../model/series.ts';
import { round } from '../../model/path.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import { marked } from '../parts/marked.tsx';

// A chart can have thousands of bars, so the parts of a bar are functions and not components.

/** Whether a bar is one of those that the chart makes quiet. Nothing writes no attribute. */
function isQuiet(model: ChartModel, { props: { focus } }: Series, row: number): true | undefined {
  const strong = focus === undefined ||
    (focus === 'peak'
      ? row === model.peak
      : focus === 'last'
      ? row === model.shown[1]
      : focus(model.rows[row]));
  return strong ? undefined : true;
}

/** Columns of two dots. One dot stands for `unit` of them, and the last one can be a part of it. */
function dots(model: ChartModel, series: Series, row: number, unit: number): VNode {
  const count = round(Number(series.values[row]) / unit);
  const part = count % 1;
  return (
    <i
      data-part='units'
      data-row={row}
      data-dim={isQuiet(model, series, row)}
      style={rowStyle(model, row, {
        '--full': Math.floor(count / 2),
        '--left': Math.floor(count % 2),
        // A smaller part would be hard to see.
        '--part': part && Math.max(part, 1 / 3),
      })}
    >
      <b data-fill='units' />
      <b data-fill='units' />
    </i>
  );
}

function bar(model: ChartModel, series: Series, row: number, high: number): VNode {
  const low = series.low[row];
  const level = model.toY(series.props.split ?? NaN);
  return (
    <i
      data-part='bar'
      data-row={row}
      data-dim={isQuiet(model, series, row)}
      data-bar={series.key}
      data-fill={high < low ? 'down' : 'up'}
      data-top={endsStack(model, series, row) || undefined}
      data-cut={level > low && level < high || undefined}
      style={rowStyle(model, row, {
        '--l': low,
        '--h': high,
        '--i': Math.max(0, row - model.shown[0]),
        '--cut': (high - level) / (high - low || 1),
      })}
    />
  );
}

/** A short line at the value that the same thing had before. */
function earlier(model: ChartModel, { props: { before } }: Series, row: number): VNode | false {
  const place = model.toY(before ? readAmount(model.rows[row], before.y) ?? NaN : NaN);
  return !Number.isNaN(place) &&
    <i data-part='was' style={rowStyle(model, row, { '--v': place })} />;
}

/** The value that stands at a bar. The last bar of a stack has the sum of the stack. */
function namedValue(model: ChartModel, series: Series, row: number): number | null {
  if (series.off || series.high[row] === null) return null;
  if (!series.stack) return series.values[row];
  return endsStack(model, series, row) ? stackSum(stackOf(model.series, series), row) : null;
}

/** The values at the bars, where the chart is wide enough for all of them. */
function labels(model: ChartModel, series: Series): VNode[] | VNode | null {
  const [first, last] = model.shown;
  const { slot, props } = series;
  if (props.values === 'peak') {
    const value = model.lead.includes(series) ? namedValue(model, series, model.peak) : null;
    return value === null ? null : marked(model, model.peak, 0, model.short(value));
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
  return room === undefined ? null : named.map(({ key, row, value, text }) => (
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
  ));
}

/** The width of the narrowest row. */
function narrowest({ from, to }: ChartModel): number {
  return -highest(to.map((end, row) => from[row] - end), -Infinity);
}

/** One row of bars. */
export function bars(model: ChartModel, series: Series): VNode {
  const { props: { track, shape, values }, slot } = series;
  // Nothing below zero can be counted in dots.
  const units = series.values.some((value) => Number(value) < 0) ? undefined : series.props.units;
  return (
    <div
      key={series.key}
      data-part='series'
      data-kind='bar'
      data-tone={series.tone}
      data-off={series.off && !series.stack || undefined}
      data-shape={shape}
      style={variables({
        '--slot': slot && slot[0] - (slot[1] - 1) / 2,
        '--of': slot?.[1],
        // The highest value and the narrowest row decide the size of every dot.
        '--most': units && Math.max(1, Math.ceil(highest(series.values) / units / 2)),
        '--narrow': units && narrowest(model),
      })}
    >
      {model.keys.map((key, row) => {
        const high = series.high[row];
        return (
          <Fragment key={key}>
            {/* A missing value is not zero, so nothing stands at its row. */}
            {high !== null && (
              <>
                {track && <i data-part='track' style={rowStyle(model, row)} />}
                {units ? dots(model, series, row, units) : bar(model, series, row, high)}
              </>
            )}
            {earlier(model, series, row)}
          </Fragment>
        );
      })}
      {values && labels(model, series)}
    </div>
  );
}
