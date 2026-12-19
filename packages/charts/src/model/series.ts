import type {
  AreaProps,
  BarProps,
  GroupsProps,
  LineProps,
  RuleProps,
  StripProps,
  TotalProps,
} from '../domain/marks.ts';
import type { Curve } from '../domain/questions.ts';
import { type LooseRow, readColumn, readNumber } from '../domain/rows.ts';

/** A mark as the model sees it: its kind and its properties. */
export interface ModelMark {
  readonly kind: string;
  readonly props: object;
  /** The marks inside of a stack or a group. */
  readonly marks?: readonly ModelMark[];
}

/** The properties of each kind of mark that the model reads. */
interface MarkProps {
  readonly rule: RuleProps;
  readonly groups: GroupsProps<LooseRow>;
  readonly strip: StripProps<LooseRow>;
  readonly total: TotalProps<LooseRow>;
}

/** The properties of all marks of one kind. */
export function propsOf<Kind extends keyof MarkProps>(
  marks: readonly ModelMark[],
  kind: Kind,
): MarkProps[Kind][] {
  return marks.filter((mark) => mark.kind === kind).map((mark) => mark.props as MarkProps[Kind]);
}

/** Every property that a line, an area or a bar can have. */
export type LayerProps = AreaProps<LooseRow> & LineProps<LooseRow> & BarProps<LooseRow>;

/** One line, area or row of bars. */
export interface Layer {
  readonly kind: 'area' | 'line' | 'bar';
  readonly props: LayerProps;
  /** Layers with the same stack stand on each other. */
  readonly stack?: ModelMark;
  /** The place among the bars that stand side by side. */
  readonly slot?: readonly [index: number, count: number];
}

function isLayer(kind: string): kind is Layer['kind'] {
  return kind === 'area' || kind === 'line' || kind === 'bar';
}

/** The layers of a chart from back to front. */
export function layersOf(marks: readonly ModelMark[]): Layer[] {
  const layers: Layer[] = [];
  for (const mark of marks) {
    const inner = mark.marks ?? [mark];
    inner.forEach(({ kind, props }, index) => {
      if (!isLayer(kind)) return;
      layers.push({
        kind,
        props: props as LayerProps,
        stack: mark.kind === 'stack' ? mark : undefined,
        slot: mark.kind === 'group' ? [index, inner.length] : undefined,
      });
    });
  }
  return layers;
}

/** The values of one layer in the unit of the data. */
export interface Series {
  /** The column, with a number when two layers show the same one. */
  readonly key: string;
  readonly label: string;
  readonly tone: string;
  readonly kind: Layer['kind'];
  readonly stacked: boolean;
  readonly slot?: Layer['slot'];
  /** A reader has hidden the series. */
  readonly off: boolean;
  readonly curve?: Curve;
  readonly props: LayerProps;
  /** The columns as they are, so the text of a decimal number keeps its digits. */
  readonly source: readonly unknown[];
  readonly values: readonly (number | null)[];
  /** The lower and the upper edge. A missing value has no upper edge. */
  readonly low: readonly number[];
  readonly high: readonly (number | null)[];
}

/** What the values of a series depend on besides their rows. */
export interface SeriesOptions {
  readonly hidden: ReadonlySet<string>;
  readonly scale: 'linear' | 'log';
  readonly problems: string[];
}

/** Read the values of all layers and put stacked ones on each other. */
export function readSeries(
  rows: readonly LooseRow[],
  layers: readonly Layer[],
  { hidden, scale, problems }: SeriesOptions,
): Series[] {
  const above = new Map<ModelMark, number[]>();
  const below = new Map<ModelMark, number[]>();
  const keys = new Map<string, number>();
  let tone = 0;
  return layers.map(({ kind, props, stack, slot }) => {
    const count = (keys.get(props.y) ?? 0) + 1;
    keys.set(props.y, count);
    const key = count === 1 ? props.y : `${props.y} ${count}`;
    const off = hidden.has(key);
    const source = rows.map((row) => readColumn(row, props.y) ?? null);
    let unreadable = 0;
    const values = source.map((value) => {
      const number = readNumber(value);
      if (number === null && value !== null) unreadable++;
      return number;
    });
    if (unreadable) {
      problems.push(
        `Values that are not numbers in "${props.y}": ${unreadable}. They show as gaps. ` +
          'Use null for a missing value.',
      );
    }
    const low: number[] = [];
    const high = values.map((value, i) => {
      if (!stack) {
        low.push(0);
        return value === null || scale === 'log' && value <= 0 ? null : value;
      }
      const sides = (value ?? 0) < 0 ? below : above;
      const sums = sides.get(stack) ?? rows.map(() => 0);
      sides.set(stack, sums);
      low.push(sums[i]);
      // A hidden series keeps its place in the stack with no height.
      if (value === null) return off ? sums[i] : null;
      if (!off) sums[i] += value;
      return sums[i];
    });
    return {
      key,
      label: props.label,
      tone: String(props.tone ?? ++tone),
      kind,
      stacked: !!stack,
      slot,
      off,
      curve: props.curve,
      props,
      source,
      values,
      low,
      high,
    };
  });
}

/** The series that a reader looks at first. */
export function leading<Item extends Series>(series: readonly Item[]): Item | undefined {
  return series.find((item) => !item.off && item.tone !== 'quiet') ??
    series.find((item) => !item.off);
}
