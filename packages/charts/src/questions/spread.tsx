/**
 * `Spread` shows how far apart values are: which ones are common and where the middle lies.
 *
 * @example
 * ```tsx
 * import { bin, Spread } from '@netscript/charts/spread';
 *
 * export const Answers = (props: { hours: number[] }) => (
 *   <Spread
 *     title='Time until an answer'
 *     description='In hours'
 *     data={bin(props.hours, 4, 48)}
 *     label='Invitations'
 *   />
 * );
 * ```
 *
 * @module
 */
import { createChart } from '../axis/create-chart.ts';
import { createMark } from '../axis/create-mark.ts';
import type { ChartContent } from '../domain/content.ts';
import { fill, SPREAD_ENGLISH, type SpreadMessages } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import { numberTexts } from '../model/axes/texts.ts';
import { type Bin, quantile } from '../model/bins.ts';
import { useForm, useMessages, useSharedSettings } from '../runtime/settings.ts';
import '../styles/spread.sheet.ts';

export { type Bin, bin } from '../model/bins.ts';

/**
 * The properties of {@link Spread}.
 *
 * @example
 * ```ts
 * import { bin, type SpreadProps } from '@netscript/charts/spread';
 *
 * const chart: SpreadProps = {
 *   title: 'Time until an answer',
 *   data: bin([2, 3, 3, 5, 9, 30], 4, 24),
 *   label: 'Invitations',
 *   form: 'dots',
 * };
 * ```
 */
export interface SpreadProps extends ChartProps {
  /** The steps in order, from `bin`. Each one counts the values between two numbers. */
  readonly data: readonly Bin[];
  /** What is counted. */
  readonly label: string;
  /** The form of this chart. The theme chooses it otherwise. */
  readonly form?: FormOf<'spread'>;
}

/** A step with its middle, at which a curve has its point. */
interface Step extends Bin {
  readonly middle: number;
}

const Chart = createChart<Step>();

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.spread = ['bars', 'dots', 'curve', 'bands', 'mirror'];

/** 10, 25, 50, 75 and 90 percent of the values lie below these numbers. */
type Parts = readonly [number, number, number, number, number];
const PARTS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

/** The middle half and the middle 80 percent, as bands over the bars. */
const Bands = createMark<{ readonly at: Parts; readonly texts: readonly string[] }>(
  'bands',
  ({ chart, at: [low, quarter, median, threeQuarters, high], texts }) => (
    <div data-part='bands' data-tone='1'>
      <i data-part='wide' style={chart.range(low, high)} />
      <i data-part='half' data-fill='block' style={chart.range(quarter, threeQuarters)} />
      <i data-part='middle' style={chart.place(median)}>
        <b>{texts[0]}</b>
      </i>
      <span style={chart.range(quarter, threeQuarters)}>
        <b>{texts[1]}</b>
      </span>
      <span data-second style={chart.range(low, high)}>
        <b>{texts[2]}</b>
      </span>
    </div>
  ),
);

/** The most dots that one column can have. */
const COLUMN = 36;
const UNITS = [1, 2, 5, 10, 15, 20, 25, 50, 100, 200, 500, 1000];

/** How many values one dot stands for. */
function dotUnit(data: readonly Bin[]): number {
  const most = data.reduce((high, { count }) => Math.max(high, count), 1);
  return UNITS.find((unit) => most / unit <= COLUMN) ?? Math.ceil(most / COLUMN);
}

/** The sentence below a chart that does not draw every value by itself. */
function explanation(
  form: FormOf<'spread'>,
  { data, label }: SpreadProps,
  messages: SpreadMessages,
  full: (value: number) => string,
): string | undefined {
  if (form === 'dots') return fill(messages.dotUnit, { count: full(dotUnit(data)), label });
  const last = data.at(-1);
  if (last?.to !== Infinity) return undefined;
  return form === 'curve' || form === 'mirror'
    ? fill(messages.notDrawn, { count: full(last.count), value: full(last.from) })
    : fill(messages.lastBar, { value: full(last.from) });
}

/**
 * Show how values spread. The heading has the median, and the theme chooses one of five forms.
 *
 * @example
 * ```tsx
 * import { bin, Spread } from '@netscript/charts/spread';
 *
 * export const Answers = (props: { hours: number[] }) => (
 *   <Spread
 *     title='Time until an answer'
 *     data={bin(props.hours, 4, 48)}
 *     label='Invitations'
 *     form='bands'
 *   />
 * );
 * ```
 *
 * @param props The steps and the texts.
 * @returns A figure with the chart.
 */
export function Spread(props: SpreadProps): ChartContent {
  const { data, label, format, figure, note, footer, form: own, ...rest } = props;
  const form = useForm('spread', FORMS, own);
  const messages = useMessages(SPREAD_ENGLISH, props.messages);
  const shared = useSharedSettings();
  const width = data.length ? data[0].to - data[0].from : 1;
  const step = Number.isFinite(width) ? width : 1;
  // Steps of 0.25 need two digits, and whole steps need none.
  const digits = Math.min(6, String(step).split('.')[1]?.length ?? 0);
  const numbers = { maximumFractionDigits: digits, ...format };
  const { full } = numberTexts(props.locale ?? shared.locale ?? 'en', numbers);

  const counted = data.some(({ count }) => count > 0);
  const at: Parts = [
    quantile(data, PARTS[0]),
    quantile(data, PARTS[1]),
    quantile(data, PARTS[2]),
    quantile(data, PARTS[3]),
    quantile(data, PARTS[4]),
  ];
  const [low, quarter, median, threeQuarters, high] = at;
  const range = (text: string, from: number, to: number) =>
    fill(text, { from: full(from), to: full(to) });
  const middleText = fill(messages.median, { value: full(median) });

  const round = form === 'curve' || form === 'mirror';
  const closed = data.filter(({ to }) => to !== Infinity);
  const rows = (round ? closed : data)
    .map((bin): Step => ({ ...bin, middle: bin.from + step / 2 }));
  return (
    <Chart.Root
      {...rest}
      data={rows}
      x={round ? 'middle' : 'from'}
      view={round && closed.length ? [closed[0].from, closed[closed.length - 1].to] : undefined}
      xFormat={numbers}
      xLabel={messages.range}
      name={({ from, to }) =>
        to === Infinity
          ? fill(messages.lastStep, { value: full(from) })
          : range(messages.step, from, to)}
      form={form}
      curve='smooth'
      figure={figure ?? (counted ? full(median) : undefined)}
      note={note ?? (counted ? messages.medianNote : undefined)}
      footer={footer ?? (counted ? explanation(form, props, messages, full) : undefined)}
    >
      {round
        ? (
          <Chart.Area
            y='count'
            label={label}
            open
            middle={[quarter, threeQuarters]}
            mirror={form === 'mirror'}
          />
        )
        : (
          <Chart.Bar
            y='count'
            label={label}
            focus={({ middle }) => middle > quarter && middle < threeQuarters}
            units={form === 'dots' ? dotUnit(data) : undefined}
          />
        )}
      {counted && form === 'bands' && (
        <Bands
          at={at}
          texts={[
            middleText,
            range(messages.half, quarter, threeQuarters),
            range(messages.mostValues, low, high),
          ]}
        />
      )}
      {counted && form !== 'bands' && <Chart.Rule x={median} label={middleText} />}
    </Chart.Root>
  );
}
