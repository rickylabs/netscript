import { Fragment, type VNode } from 'preact';
import { type LooseRow, readColumn, readNumber } from '../../domain/rows.ts';
import type { ChartModel, Series } from '../../model/chart-model.ts';
import { endsStack, highest } from '../../model/reading.ts';
import { rowStyle, variables } from '../../runtime/style.ts';

/** The bars that a chart keeps strong. The other ones become quiet. */
function isStrong(model: ChartModel, { props: { focus } }: Series, row: number): boolean {
  if (focus === undefined) return true;
  if (focus === 'peak') return row === model.peak;
  return focus === 'last' ? row === model.shown[1] : focus(model.rows[row]);
}

/** The name under which a movement finds a bar. */
export const barKey = (series: Series, rowKey: string): string => `${series.key} ${rowKey}`;

/** Columns of two dots. The tallest column decides the size of a dot. */
function Dots({ model, series, row, strong, unit, most }: {
  readonly model: ChartModel;
  readonly series: Series;
  readonly row: number;
  readonly strong: boolean;
  readonly unit: number;
  readonly most: number;
}): VNode {
  const count = Math.round((series.values[row] ?? 0) / unit);
  const style = {
    ...rowStyle(model, row),
    ...variables({
      '--full': Math.floor(count / 2),
      '--left': count % 2,
      '--most': Math.max(1, Math.ceil(most / unit / 2)),
    }),
  };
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
  const style = {
    ...rowStyle(model, row),
    ...variables({
      '--l': low,
      '--h': high,
      '--i': Math.max(0, row - model.shown[0]),
      '--cut': (high - level) / (high - low || 1),
    }),
  };
  return (
    <i
      data-part='bar'
      data-bar={barKey(series, model.keys[row])}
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
  const value = before ? readNumber(readColumn(source, before.y)) : null;
  if (value === null || Number.isNaN(model.toY(value))) return null;
  return (
    <i
      data-part='was'
      data-inside={value < (series.values[row] ?? 0) || undefined}
      style={{ ...rowStyle(model, row), ...variables({ '--v': model.toY(value) }) }}
    />
  );
}

/** One row of bars. */
export function Bars(
  { model, series }: { readonly model: ChartModel; readonly series: Series },
): VNode {
  const { props: { track, shape, values, units }, slot } = series;
  const most = units ? highest(series.values) : 0;
  const place = slot ? { '--slot': slot[0] - (slot[1] - 1) / 2, '--of': slot[1] } : {};
  return (
    <div
      data-part='series'
      data-kind='bar'
      data-tone={series.tone}
      data-off={series.off && !series.stacked || undefined}
      data-shape={shape}
      style={variables(place)}
    >
      {model.keys.map((key, row) => {
        const strong = isStrong(model, series, row);
        const value = series.high[row] === null ? null : series.values[row];
        const named = values === 'all' || values === 'peak' && row === model.peak;
        return (
          <Fragment key={key}>
            {track && <i data-part='track' style={rowStyle(model, row)} />}
            {units
              ? <Dots {...{ model, series, row, strong, most }} unit={units} />
              : <Bar {...{ model, series, row, strong }} />}
            <Earlier {...{ model, series, row }} source={model.rows[row]} />
            {named && value !== null && (
              <span
                data-part='label'
                style={{
                  ...rowStyle(model, row),
                  ...variables({ '--v': series.high[row] ?? undefined }),
                }}
              >
                {model.short(value)}
              </span>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
