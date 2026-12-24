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
import { fill, SPREAD_ENGLISH } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import { digitsOf, numberTexts } from '../model/axes/number-texts.ts';
import { type Bin, quantile, total } from '../model/bins.ts';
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
  /**
   * The steps in order, from `bin` or from a query. Each one counts the values between two numbers.
   * Steps can have different widths. The height of a bar is always the count, also of a wide one.
   */
  readonly data: readonly Bin[];
  /** What is counted. */
  readonly label: string;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'spread'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'spread'>;
}

/** A step with its middle, at which a curve has its point, and whether its column is strong. */
interface Step extends Bin {
  readonly middle: number;
  readonly isStrong: boolean;
}

const Chart = createChart<Step>();

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.spread = ['bars', 'dots', 'curve', 'bands', 'mirror'];

/** A tenth, a quarter, half, three quarters and nine tenths of the values. */
const PARTS = [0.1, 0.25, 0.5, 0.75, 0.9];

/** The middle half and the middle 80 percent, as bands over the bars. Each has its text below. */
const Bands = createMark<{ readonly at: readonly number[]; readonly texts: readonly string[] }>(
  'Bands',
  ({ chart, at: [low, quarter, median, threeQuarters, high], texts }) => (
    <div data-part='bands' data-tone='1'>
      <i data-part='wide' style={chart.range(low, high)} />
      <i data-part='half' data-fill='block' style={chart.range(quarter, threeQuarters)} />
      <i data-part='middle' style={chart.place(median)} />
      <i data-part='span' style={chart.range(quarter, threeQuarters)} />
      <i data-part='span' style={chart.range(low, high)} />
      {[median, (quarter + threeQuarters) / 2, (low + high) / 2].map((middle, i) => (
        <span key={i} data-part='text' style={chart.place(middle)}>
          <bdi>{texts[i]}</bdi>
        </span>
      ))}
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
  const { data, label, format, figure, note, footer, form: own, suggest, ...rest } = props;
  const wish = useForm('spread', FORMS, own, suggest);
  const messages = useMessages(SPREAD_ENGLISH, props.messages);
  const shared = useSharedSettings();
  const closed = data.filter(({ to }) => to !== Infinity);
  const isCounted = ({ count }: Bin) => count > 0;
  // A curve leaves out the last step without an end. Alone, this step needs a bar.
  const round = (wish === 'curve' || wish === 'mirror') &&
    (closed.some(isCounted) || !data.some(isCounted));
  const form = round || wish === 'bands' || wish === 'dots' ? wish : 'bars';
  // Steps of 0.25 need two decimal places, and whole steps need none.
  const digits = Math.max(
    0,
    ...data.flatMap(({ from, to }) => [digitsOf(`${from}`), digitsOf(`${to}`)]),
  );
  const numbers = { maximumFractionDigits: digits, ...format };
  const locale = props.locale ?? shared.locale ?? 'en';
  const { full } = numberTexts(locale, numbers);
  const percent = numberTexts(locale, { style: 'percent', maximumFractionDigits: 0 }).full;

  const counted = data.some(isCounted);
  const at = PARTS.map((part) => quantile(data, part));
  const [low, quarter, median, threeQuarters, high] = at;
  // Nobody knows how far the values of the last step go.
  const last = data[data.length - 1];
  const open = closed.length < data.length ? last.from : Infinity;
  const read = (value: number) =>
    value < open ? full(value) : fill(messages.lastStep, { value: full(value) });
  const range = (text: string, from: number, to: number) =>
    fill(text, { from: full(from), to: read(to) });
  // The heading has the number, unless the app puts another one there.
  const middleText = figure === undefined ? messages.median : `${messages.median} ${read(median)}`;

  const all = total(data);
  let before = 0;
  const rows = (round ? closed : data).map((bin): Step => {
    // A column is strong when the middle of its values belongs to the middle half of all values.
    // This compares numbers of values and no places, so 0.1 and 0.3 are as exact as 1 and 3. An
    // empty step beside the strong ones draws nothing, so the text does not name it.
    const isStrong = bin.count > 0 && Math.abs(2 * before + bin.count - all) <= all / 2;
    before += bin.count;
    return { ...bin, isStrong, middle: bin.to === Infinity ? bin.from : (bin.from + bin.to) / 2 };
  });
  const strong = rows.filter(({ isStrong }) => isStrong);
  const name = ({ from, to }: Pick<Bin, 'from' | 'to'>) =>
    to === Infinity
      ? fill(messages.lastStep, { value: full(from) })
      : fill(messages.step, { from: full(from), to: full(to) });
  // The sentences below the chart: what a dot counts, what is stronger, and what is not drawn.
  const sentences = () =>
    [
      form === 'dots' && fill(messages.dotUnit, { count: full(dotUnit(data)), label }),
      // The bands show the middle half above the columns, so all columns are equal there. A curve
      // has no strong part when most values lie in the last step without an end.
      round
        ? quarter < open && range(messages.stronger, quarter, threeQuarters)
        : form !== 'bands' && fill(messages.strongerColumns, {
          share: percent(total(strong) / all),
          range: name({ from: strong[0].from, to: strong[strong.length - 1].to }),
        }),
      open < Infinity && fill(round ? messages.notDrawn : messages.lastColumn, {
        count: full(last.count),
        value: full(open),
      }),
    ].filter(Boolean).join(' ') || undefined;
  return (
    <Chart.Root
      {...rest}
      data={rows}
      x={round ? 'middle' : 'from'}
      xTo={round ? undefined : 'to'}
      view={round && closed.length ? [closed[0].from, closed[closed.length - 1].to] : undefined}
      xFormat={numbers}
      xLabel={messages.range}
      name={name}
      form={form}
      curve='smooth'
      figure={figure ?? (counted ? read(median) : undefined)}
      note={note ?? (counted ? messages.medianNote : undefined)}
      footer={footer ?? (counted ? sentences() : undefined)}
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
            focus={({ isStrong }) => form !== 'bands' && isStrong}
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
      {form !== 'bands' && <Chart.Rule x={counted ? median : NaN} label={middleText} />}
    </Chart.Root>
  );
}
