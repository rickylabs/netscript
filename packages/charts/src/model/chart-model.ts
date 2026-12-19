import type { LooseRow, Position } from '../domain/rows.ts';
import type { RootProps } from '../domain/root.ts';
import { type Group, readGroups } from './groups.ts';
import { readRows, toNumber } from './rows.ts';
import { type Layer, layersOf, leading, type ModelMark, propsOf } from './series.ts';
import { readSeries, type Series as ReadSeries } from './series.ts';
import { axisSteps } from './axes/steps.ts';
import { numberTexts, timeTexts } from './axes/texts.ts';
import { levelOf, nameTicks, type Tick, withRoom } from './axes/ticks.ts';
import { timeTicks } from './axes/time-ticks.ts';
import { valueAxis } from './axes/value-axis.ts';
import { valueTicks } from './axes/value-ticks.ts';

/** The properties of a chart that decide what it draws. */
export type ModelOptions = Pick<
  RootProps<LooseRow>,
  | 'data'
  | 'x'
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
}

/** A group in axis units. */
export interface PlacedGroup extends Group {
  readonly from: number;
  readonly to: number;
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
  readonly series: readonly Series[];
  readonly groups: readonly PlacedGroup[];
  /** The visible range of both axes. */
  readonly x: AxisRange;
  readonly y: AxisRange;
  /** The first and the last visible row. Without rows, the last one is -1. */
  readonly shown: readonly [first: number, last: number];
  readonly xTicks: readonly Tick[];
  readonly yTicks: readonly Tick[];
  /** The visible row with the highest value of the leading series. */
  readonly peak: number;
  /** No series has a value. */
  readonly empty: boolean;
  /** What the chart cannot draw as it is, for a warning in development. */
  readonly problems: readonly string[];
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

/** The range of the axis that shows, in the unit of the data. */
function visibleRange(
  from: number,
  to: number,
  view: AxisRange | undefined,
  live: number | undefined,
): AxisRange {
  const [a, b] = view ?? [live === undefined ? from : to - live, to];
  if (a === b || !Number.isFinite(a) || !Number.isFinite(b)) return [from, to];
  return a < b ? [a, b] : [b, a];
}

/** The rows inside of a range. At least one row stays, so a chart never loses its shape. */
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

function hasBars(layers: readonly Layer[], marks: readonly ModelMark[]): boolean {
  return layers.some(({ kind }) => kind === 'bar') || marks.some(({ kind }) => kind === 'strip');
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
  const { locale = 'en', timeZone = 'UTC', format = {}, scale = 'linear', live } = options;
  const problems: string[] = [];
  const source = readRows(options.data, options.x, problems);
  const { kind, rows, keys, values } = source;
  const time = kind === 'time';
  const layers = layersOf(marks);
  const band = hasBars(layers, marks);
  const grouping = propsOf(marks, 'groups').at(0);
  const members = grouping && rows.map((row) => grouping.by(row));
  const { listed, starts, ends, step } = axisSteps(source, timeZone, band, members);
  const read = readSeries(rows, layers, { hidden, scale, problems });

  // ---- The horizontal axis ----
  const place = (position: Position): number => {
    if (!listed) return toNumber(position);
    return starts[keys.indexOf(String(kind === 'name' ? position : toNumber(position)))] ?? NaN;
  };
  const count = rows.length;
  const alone = !band && !listed && count === 1 ? step / 2 : 0;
  const left = (starts[0] ?? 0) - alone;
  const right = (band || listed ? ends[count - 1] : starts[count - 1]) ?? left + 1;
  const part = options.view;
  const range = visibleRange(
    left,
    count ? right + alone : left + 1,
    part && [place(part[0]), place(part[1]) + (listed ? 1 : 0)],
    live,
  );
  const shown = visibleRows(starts, ends, range, band);

  // ---- The vertical axis ----
  const log = scale === 'log';
  const zero = !log && (options.zero !== false || read.some((series) => series.stacked));
  const rules = propsOf(marks, 'rule').map((rule) => rule.y);
  const levels = valueAxis(rows, read, shown, { scale, zero, contains: rules });
  const height = (value: number) => log ? Math.log10(value) : value;
  const bottom = height(levels[0]);
  const top = height(levels[levels.length - 1]);

  // ---- Units ----
  // Days, names and grouped rows count in different units. A change of unit starts a new drawing.
  const name = `${listed ? 'rows' : kind} ${scale}`;
  let units = kept?.name === name
    ? kept
    : { name, start: left, width: live ?? right + alone - left, height: Math.abs(top) || 1 };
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
    };
  });
  const middle = (row: number) => toU(band || listed ? (starts[row] + ends[row]) / 2 : starts[row]);

  // ---- Texts ----
  const numbers = numberTexts(locale, format);
  const along = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, ...options.xFormat });
  const span = count ? values[count - 1] - values[0] : 0;
  const times = timeTexts(locale, timeZone, step, span);
  const label = (row: number, beside?: number): string => {
    if (options.name) return options.name(rows[row]);
    if (kind === 'name') return keys[row];
    if (!time) return along.format(values[row]);
    return beside === undefined
      ? times.row(values[row])
      : times.beside(values[row], values[beside]);
  };
  const xTicks = (): Tick[] => {
    if (members || !count) return [];
    if (kind === 'name') return nameTicks(keys, middle);
    if (count === 1) return [{ key: keys[0], at: middle(0), text: label(0) }];
    const [from, to] = range;
    if (time) {
      const ticks = timeTicks(from, band ? to - 1 : to, timeZone, step);
      const texts = ticks.map((tick) => {
        // A tick in a bar chart names the bar, so it stands under the middle of it.
        const bar = band ? starts.indexOf(tick.moment) : -1;
        const at = bar < 0 ? toU(tick.moment) : middle(bar);
        return { key: String(tick.moment), at, text: times.tick(tick) };
      });
      // The labels of a live chart move, so one of them may stand pulled in at an end.
      return withRoom(texts, ticks.map((tick) => tick.level), live === undefined ? 1 : 1.3);
    }
    const ticks = valueTicks(from, to, 8).filter((value) => value >= from && value <= to);
    return withRoom(
      ticks.map((value) => ({ key: String(value), at: toU(value), text: along.format(value) })),
      ticks.map((_, index) => levelOf(index)),
    );
  };

  // ---- The highest bar ----
  const lead = leading(series);
  const stack = lead?.stacked ? series.filter((item) => item.stacked) : lead ? [lead] : [];
  let peak = Math.max(shown[0], 0);
  let highest = -Infinity;
  for (let row = shown[0]; row <= shown[1]; row++) {
    for (const item of stack) {
      const value = item.high[row];
      if (value !== null && value > highest) [peak, highest] = [row, value];
    }
  }

  const texts = numbers.labels(levels);
  return {
    rows,
    keys,
    kind,
    units,
    from: starts.map(toU),
    at: starts.map((_, row) => middle(row)),
    to: ends.map(toU),
    band,
    series,
    groups: (grouping && members ? readGroups(rows, members, grouping) : [])
      .map((group) => ({
        ...group,
        from: toU(starts[group.first]),
        to: toU(ends[group.last]),
      })),
    x: [toU(range[0]), toU(range[1])],
    y: [floor, top / units.height],
    shown,
    xTicks: xTicks(),
    yTicks: levels.map((value, i) => ({ key: String(value), at: toY(value), text: texts[i] })),
    peak,
    empty: !series.some((item) => item.values.some((value) => value !== null)),
    problems,
    view(first, last): readonly [Position, Position] {
      if (kind === 'name') return [keys[first], keys[last]];
      const end = band && !listed ? ends[last] : values[last];
      return time ? [new Date(values[first]), new Date(end)] : [values[first], end];
    },
    toX: (position) => toU(place(position) + (listed ? 0.5 : 0)),
    toY,
    label,
    full: numbers.full,
    short: numbers.short,
  };
}
