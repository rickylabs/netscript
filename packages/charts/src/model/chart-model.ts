import { type LooseRow, type Position, readAmount } from '../domain/rows.ts';
import type { StripProps } from '../domain/marks.ts';
import type { RootProps } from '../domain/root.ts';
import { reduceSeries } from './path.ts';
import { placeOn, readRows, toNumber } from './rows.ts';
import { layersOf, leading, type ModelMark, propsOf } from './series.ts';
import { readSeries, type Series as ReadSeries } from './series.ts';
import { edgeOf, highest } from './reading.ts';
import { numberFormat } from './axes/formats.ts';
import { axisSteps } from './axes/steps.ts';
import { numberTexts } from './axes/number-texts.ts';
import { timeTexts } from './axes/texts.ts';
import { levelOf, nameTicks, type Tick, withRoom } from './axes/ticks.ts';
import { timeTicks } from './axes/time-ticks.ts';
import { valueAxis } from './axes/value-axis.ts';
import { numberTicks } from './axes/value-ticks.ts';

/** The properties of a chart that decide what it draws. */
export type ModelOptions = Pick<
  RootProps<LooseRow>,
  | 'data'
  | 'x'
  | 'xTo'
  | 'view'
  | 'live'
  | 'scale'
  | 'zero'
  | 'curve'
  | 'timeZone'
  | 'locale'
  | 'format'
  | 'xFormat'
  | 'name'
>;

/** A series in axis units. */
export interface Series extends ReadSeries {
  /** Where the fill of an area ends. */
  readonly base: number;
  /** The fill ends at a value that the app chose. */
  readonly split: boolean;
  /** The rows that a line is drawn from. A long series does not need all of them. */
  readonly drawn: readonly number[];
}

/** A range in axis units. */
export type AxisRange = readonly [from: number, to: number];

/**
 * The units of the axes. They are fixed on the first render, so a mark keeps its coordinates when
 * the view or the data changes.
 */
export interface AxisUnits {
  /** What one step of the axes means. A chart only moves between views of the same unit. */
  readonly name: string;
  readonly start: number;
  readonly width: number;
  readonly height: number;
}

/** Everything that a chart draws, as plain numbers. */
export interface ChartModel {
  readonly rows: readonly LooseRow[];
  /** The name of each position. It stays the same when the data or the view changes. */
  readonly keys: readonly string[];
  readonly kind: 'time' | 'number' | 'name';
  readonly units: AxisUnits;
  /** The start, the middle and the end of each row, in axis units. */
  readonly from: readonly number[];
  readonly at: readonly number[];
  readonly to: readonly number[];
  /** A row covers a part of the axis, like a bar. */
  readonly band: boolean;
  /** From the start to the middle of the narrowest row, in the unit of the data. */
  readonly half: number;
  readonly series: readonly Series[];
  /** The series that a reader looks at first, or the visible parts of its stack. */
  readonly lead: readonly Series[];
  /** The measures under the axis. */
  readonly strips: readonly StripProps<LooseRow>[];
  /** The visible range of both axes. */
  readonly x: AxisRange;
  readonly y: AxisRange;
  /** The first and the last visible row. Without rows, the last one is -1. */
  readonly shown: readonly [first: number, last: number];
  readonly xTicks: readonly Tick[];
  readonly yTicks: readonly Tick[];
  /** The visible row with the highest value. */
  readonly peak: number;
  /** The upper edge of everything that the plot shows, so a text above it lies on nothing. */
  readonly top: number;
  /** The plot holds more than bars, so a text above a bar could lie on something. */
  readonly mixed: boolean;
  /** No series has a value. */
  readonly empty: boolean;
  /** From the start of one row to the end of another one. */
  view(first: number, last: number): readonly [Position, Position];
  toX(position: Position): number;
  /** The place of a value. Zero and negative values have none on a logarithmic scale. */
  toY(value: number): number;
  /** The name of a row. Beside another row of the same day, the time is enough. */
  label(row: number, beside?: number): string;
  full(value: unknown): string;
  short(value: number): string;
}

/** The rows inside a range. At least one row stays, so a chart never loses its shape. */
function visibleRows(
  starts: readonly number[],
  ends: readonly number[],
  [from, to]: AxisRange,
  band: boolean,
): readonly [number, number] {
  let first = 0;
  let last = starts.length - 1;
  while (first < last && (band ? ends[first] <= from : starts[first] < from)) first++;
  while (last > first && (band ? starts[last] >= to : starts[last] > to)) last--;
  return [first, last];
}

/**
 * Compute a chart from its rows and marks.
 *
 * @param hidden The keys of the series that a reader has hidden.
 * @param kept The units of the render before, so that marks keep their coordinates.
 */
export function chartModel(
  options: ModelOptions,
  marks: readonly ModelMark[],
  hidden: ReadonlySet<string> = new Set(),
  kept?: AxisUnits,
): ChartModel {
  const { locale = 'en', timeZone = 'UTC', format = {}, live } = options;
  const source = readRows(options.data, options.x);
  const { kind, rows, keys, values } = source;
  const time = kind === 'time';
  const layers = layersOf(marks);
  // The parts of a stack add up, and logarithms do not.
  const scale = layers.some(({ stack }) => stack) ? 'linear' : options.scale ?? 'linear';
  const band = [...layers, ...marks].some(({ kind }) => kind === 'bar' || kind === 'strip');
  const [grouping] = propsOf(marks, 'groups');
  const members = grouping && rows.map((row) => grouping.by(row));
  const { listed, starts, ends, step } = axisSteps(source, {
    timeZone,
    band,
    members,
    to: options.xTo,
  });
  const read = readSeries(rows, layers, { hidden, scale });

  // ---- The horizontal axis ----
  const place = (position: Position): number => {
    if (!listed) return toNumber(position);
    return starts[keys.indexOf(String(placeOn(kind, position)))] ?? NaN;
  };
  const count = rows.length;
  // A single point stands in the middle of its axis.
  const alone = !band && !listed && count === 1 ? step / 2 : 0;
  const left = (starts[0] ?? 0) - alone;
  const right = ((band || listed ? ends : starts)[count - 1] ?? left + 1) + alone;
  const [start, stop] = (options.view ?? []).map(place).sort((a, b) => a - b);
  const part = stop + (listed ? 1 : 0) - start;
  // A view of one moment, or of names that the axis does not have, shows the whole axis.
  const range: AxisRange = part > 0 && part < Infinity
    ? [start, start + part]
    : [live === undefined ? left : right - live, right];
  const shown = visibleRows(starts, ends, range, band);

  // ---- The vertical axis ----
  const log = scale === 'log';
  const zero = !log && (options.zero !== false || read.some((series) => series.stack));
  const rules = propsOf(marks, 'rule').flatMap(({ y }) => y ?? []);
  const levels = valueAxis(rows, read, shown, { scale, zero, contains: rules });
  const height = (value: number) => log ? Math.log10(value) : value;
  const bottom = height(levels[0]);
  const top = height(levels[levels.length - 1]);

  // ---- Units ----
  // Days, names and grouped rows count in different units. A change of unit starts a new drawing.
  const name = `${listed ? 'rows' : kind} ${scale}`;
  let units = kept?.name === name
    ? kept
    : { name, start: left, width: live ?? right - left, height: Math.abs(top) || 1 };
  // A live chart runs for days. Small numbers near the window keep its drawing exact.
  if (live && Math.abs(left - units.start) > 50 * units.width) units = { ...units, start: left };
  const toU = (value: number) => (value - units.start) / units.width;
  const toY = (value: number) => log && value <= 0 ? NaN : height(value) / units.height;
  const floor = bottom / units.height;
  const series = read.map((item): Series => {
    const base = item.props.base === undefined ? NaN : toY(item.props.base);
    const split = !Number.isNaN(base);
    return {
      ...item,
      curve: item.curve ?? options.curve,
      low: item.low.map((value) => log ? floor : toY(value)),
      high: item.high.map((value) => value === null ? null : toY(value)),
      base: split ? base : log ? floor : 0,
      split,
      drawn: reduceSeries(item.high),
    };
  });
  const middle = (row: number) => toU(band || listed ? (starts[row] + ends[row]) / 2 : starts[row]);

  // ---- Texts ----
  const { full, short, labels } = numberTexts(locale, format);
  const along = numberFormat(locale, { maximumFractionDigits: 2, ...options.xFormat });
  const span = count ? values[count - 1] - values[0] : 0;
  const times = timeTexts(locale, timeZone, step, span);
  const label = (row: number, beside?: number): string => {
    if (options.name) return options.name(rows[row]);
    if (kind === 'name') return keys[row];
    if (!time) return along.format(values[row]);
    return times.row(values[row], beside === undefined ? undefined : values[beside]);
  };
  const xTicks = (): Tick[] => {
    if (members || !count) return [];
    if (kind === 'name') return nameTicks(keys, middle);
    if (count === 1) return [{ key: keys[0], at: middle(0), text: label(0) }];
    const [from, to] = range;
    if (time) {
      const ticks = timeTicks(from, band ? to - 1 : to, timeZone, step);
      // A tick in a bar chart names the bar, so it stands under the middle of it. When some ticks
      // lie inside of bars, all of them stand at their moment, so equal steps look equal. A tick
      // between two bars, such as a Sunday between weekdays, moves by half a bar like the others.
      const names = band &&
        !ticks.some(({ moment }) =>
          starts.some((start, row) => start < moment && moment < ends[row])
        );
      const half = names ? middle(0) - toU(starts[0]) : 0;
      const texts = ticks.map((tick) => {
        const bar = names ? starts.indexOf(tick.moment) : -1;
        const at = bar < 0 ? toU(tick.moment) + half : middle(bar);
        return { key: String(tick.moment), at, text: times.tick(tick), level: tick.level };
      });
      // The labels of a live chart move, so one of them may stand pulled in at an end.
      return withRoom(texts, live === undefined ? 1 : 1.3);
    }
    const exact = numberFormat(locale, {
      ...options.xFormat,
      maximumFractionDigits: 12,
      maximumSignificantDigits: undefined,
    });
    const text = options.xFormat ? along : exact;
    const ticks = numberTicks(
      from,
      to,
      step,
      (value) => text.format(value) === exact.format(value),
    );
    return withRoom(ticks.map((value, i) => (
      { key: String(value), at: toU(value), text: text.format(value), level: levelOf(i) }
    )));
  };

  // ---- The highest marks ----
  const lead = leading(series);
  const y: AxisRange = [floor, top / units.height];
  const heights = rows.map((_, row) =>
    row < shown[0] || row > shown[1]
      ? -Infinity
      : highest(lead.map(({ high }) => high[row]), -Infinity)
  );
  // A line comes from the row before the view and goes on to the one after it.
  const [before, after] = [Math.max(shown[0] - 1, 0), shown[1] + 2];
  const edges = series.filter(({ off }) => !off).flatMap((item) =>
    rows.slice(before, after).flatMap((row, i) => [
      item.props.track ? y[1] : edgeOf(y, item, before + i),
      item.props.before ? toY(readAmount(row, item.props.before.y) ?? NaN) : null,
    ])
  );

  const texts = labels(levels);
  return {
    rows,
    keys,
    kind,
    units,
    from: starts.map(toU),
    at: starts.map((_, row) => middle(row)),
    to: ends.map(toU),
    band,
    half: band ? step / 2 : 0,
    series,
    lead,
    strips: propsOf(marks, 'strip'),
    x: [toU(range[0]), toU(range[1])],
    y,
    shown,
    xTicks: xTicks(),
    yTicks: levels.map((value, i) => ({ key: String(value), at: toY(value), text: texts[i] })),
    // Without a value, the first visible row counts.
    peak: Math.max(shown[0], heights.indexOf(highest(heights, -Infinity)), 0),
    top: highest([...edges, ...rules.map(toY)], y[0]),
    mixed: rules.length > 0 ||
      layers.some(({ kind, props }) => kind !== 'bar' || props.before || props.track),
    empty: !series.some((item) => item.high.some((value) => value !== null)),
    view(first, last): readonly [Position, Position] {
      if (kind === 'name') return [keys[first], keys[last]];
      const end = band && !listed ? ends[last] : values[last];
      return time ? [new Date(values[first]), new Date(end)] : [values[first], end];
    },
    toX: (position) => toU(place(position) + (listed ? 0.5 : 0)),
    toY,
    label,
    full,
    short,
  };
}
