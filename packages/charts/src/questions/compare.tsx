/**
 * `Compare` shows what changed between two moments, or between two versions, of the same things.
 *
 * @example
 * ```tsx
 * import { Compare } from '@netscript/charts/compare';
 *
 * interface Team {
 *   team: string;
 *   members: number;
 *   lastYear: number;
 * }
 *
 * export const Teams = (props: { teams: Team[] }) => (
 *   <Compare
 *     title='Members by team'
 *     data={props.teams}
 *     name='team'
 *     value='members'
 *     before='lastYear'
 *     labels={['Last year', 'This year']}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import type { ChartContent } from '../domain/content.ts';
import { COMPARE_ENGLISH } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure, Keys, RowName } from '../figure/chart-figure.tsx';
import { numberFormat } from '../model/axes/formats.ts';
import { changeText, DASH } from '../model/axes/number-texts.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import {
  between,
  longestOf,
  rangeOf,
  readFigureRows,
  readValues,
  sumOf,
} from '../model/figure-rows.ts';
import { spreadOut } from '../model/label-places.ts';
import { round } from '../model/path.ts';
import { useForm, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/compare.sheet.ts';

/**
 * The properties of {@link Compare}.
 *
 * @example
 * ```ts
 * import type { CompareProps } from '@netscript/charts/compare';
 *
 * interface Team {
 *   team: string;
 *   members: number;
 *   lastYear: number | null;
 * }
 * const chart: CompareProps<Team> = {
 *   title: 'Members by team',
 *   data: [{ team: 'Support', members: 42, lastYear: 28 }],
 *   name: 'team',
 *   value: 'members',
 *   before: 'lastYear',
 *   labels: ['Last year', 'This year'],
 *   form: 'waterfall',
 * };
 * ```
 */
export interface CompareProps<Row> extends ChartProps {
  /** The rows in the order in which they stand. Two rows can have the same name. */
  readonly data: readonly Row[];
  /** The name of a row: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** The value at the later moment: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** The value at the earlier moment: a column with numbers, or a function. */
  readonly before: RowAmount<Row>;
  /** The names of the two moments, the earlier one first. */
  readonly labels?: readonly [before: string, now: string];
  /** Where the name of a row leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'compare'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'compare'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.compare = [
  'range',
  'pairs',
  'bars',
  'columns',
  'waterfall',
  'slope',
  'change',
];
/** The longest number beside a mark, and the longest change. */
const LONGEST = 11;
const LONGEST_CHANGE = 8;
/** More columns than this have no room for their names, so they stay rows at every width. */
const MOST_COLUMNS = 12;
/** The height of the lines in `slope` and of a name beside them, in rem. */
const HEIGHT = 12;
const NAME = 1.25;

type Value = number | null;

/** Where two values of a row move to. */
const wayOf = (before: Value, now: Value) =>
  before === null || now === null || before === now ? undefined : now > before ? 'up' : 'down';

/**
 * Show two values of each row and the change between them.
 *
 * @example
 * ```tsx
 * import { Compare } from '@netscript/charts/compare';
 *
 * interface Route {
 *   route: string;
 *   stable: number;
 *   next: number;
 * }
 *
 * export const Routes = (props: { routes: Route[] }) => (
 *   <Compare
 *     title='Time to answer by route'
 *     description='Milliseconds, p99'
 *     data={props.routes}
 *     name='route'
 *     value='next'
 *     before='stable'
 *     labels={['Stable', 'Next']}
 *     href={(row) => `/routes${row.route}`}
 *     form='slope'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Compare<Row>(props: CompareProps<Row>): ChartContent {
  const { title, data, href } = props;
  const form = useForm('compare', FORMS, props.form, props.suggest);
  const texts = useTexts(props);
  const amounts = amountsOf(
    texts,
    form === 'columns' || form === 'waterfall' ? 6 : LONGEST,
  );
  const messages = useMessages(COMPARE_ENGLISH, props.messages);
  const [earlier, later] = props.labels ?? [messages.before, messages.now];
  const { names, keys, raw, values } = readFigureRows(
    data,
    props.name,
    props.value,
  );
  const then = readValues(data, props.before);
  const whole = values.map((now, i) => now !== null && then.values[i] !== null);
  const gaps = whole.filter((both) => !both).length;
  useProblems(
    title,
    () => [
      unreadableText('value', raw, values),
      unreadableText('before', then.raw, then.values),
      form === 'pairs' && negativeText('value', [...values, ...then.values]),
      form === 'waterfall' && gaps > 0 &&
      `Rows without one of their two values: ${gaps}. The waterfall has no step for them, and its ` +
        'two totals do not contain them.',
    ],
    [data, form],
  );

  const [low, high] = rangeOf([...values, ...then.values]);
  // A bar shows an amount, so its scale holds zero. Between two dots only the distance counts.
  const from = form === 'range' && low > 0 ? low * 0.6 : Math.min(0, low);
  const to = Math.max(0, high);
  const place = (value: number) => between(value, from, to);
  const span = (a: number, b: number) =>
    variables({ '--from': Math.min(a, b), '--q': Math.abs(b - a) });
  const fillOf = (value: number) => value < 0 ? 'start' : 'end';

  /** The change of a row as a part of its earlier value. */
  const moves = values.map((now, i) => {
    const before = then.values[i];
    const size = Math.abs(before ?? 0);
    const move = before === null || now === null || !size ? NaN : now / size - before / size;
    return Number.isFinite(move) ? move : null;
  });
  const changeOf = (i: number) => {
    const move = moves[i];
    if (move === null) return DASH;
    const text = changeText(then.values[i], values[i], texts.locale)!;
    return text.length <= LONGEST_CHANGE ? text : numberFormat(texts.locale, {
      style: 'percent',
      notation: 'scientific',
      maximumFractionDigits: 0,
      signDisplay: 'exceptZero',
    }).format(move).replace('-', '−');
  };
  /** The text of one side that only the drawing tells apart, for a screen reader. */
  const words = (text: string) => <span class='ns-plot-words'>{`${text} `}</span>;
  const nameOf = (i: number, blank: boolean) => (
    <RowName href={href?.(data[i])} blank={blank}>{names[i]}</RowName>
  );
  /** A number above two columns stands on the higher one. */
  const top = (i: number) =>
    form === 'columns'
      ? span(
        0,
        Math.max(place(0), place(values[i] ?? 0), place(then.values[i] ?? 0)),
      )
      : undefined;
  const now = (i: number) => <b style={top(i)}>{words(later)}{amounts.show(raw[i])}</b>;
  const before = (i: number) => (
    <span data-part='before'>{words(earlier)}{amounts.show(then.raw[i])}</span>
  );
  const change = (i: number) => (
    <em
      data-way={moves[i] === null ? undefined : wayOf(then.values[i], values[i])}
    >
      <bdi>{changeOf(i)}</bdi>
    </em>
  );
  const upright = data.length <= MOST_COLUMNS || undefined;

  const waterfall = (blank: boolean): VNode => {
    const sums = [then.values, values].map((list) => sumOf(list.filter((_, i) => whole[i])));
    // Parts of the highest value, because a sum of very large ones is no finite number.
    const unit = Math.max(Math.abs(low), Math.abs(high)) || 1;
    const part = (value: number | null) => Number(value) / unit;
    const run = [sumOf(then.values.filter((_, i) => whole[i]).map(part))];
    values.forEach((value, i) =>
      run.push(run[i] + (whole[i] ? part(value) - part(then.values[i]) : 0))
    );
    const [lowest, highest] = rangeOf(run);
    // The steps need most of the room, so a high total starts above zero, and a cut shows it.
    const start = lowest - (highest - lowest) / 2;
    const cut = start > 0 && highest > lowest;
    const floor = cut ? start : Math.min(0, lowest);
    const top = Math.max(0, highest, floor);
    const at = (value: number) => between(value, floor, top);
    const total = (
      label: string,
      sum: number,
      value: number,
      quiet: boolean,
    ) => (
      <li
        key={quiet ? 'before' : 'now'}
        data-tone={quiet ? 'quiet' : 1}
        data-total={cut ? 'cut' : ''}
      >
        <span data-part='name'>
          <bdi>{label}</bdi>
        </span>
        <div
          data-part='lane'
          aria-hidden='true'
          style={{
            ...span(at(Math.max(0, floor)), at(value)),
            ...variables({ '--end': at(value) }),
          }}
        >
          <i
            data-part='reach'
            data-fill='block'
            data-dim={quiet || undefined}
          />
        </div>
        <b style={span(at(Math.max(0, floor)), at(value))}>
          {amounts.show(sum)}
        </b>
      </li>
    );
    return (
      <ol data-part='rows' data-upright={upright}>
        {total(earlier, sums[0], run[0], true)}
        {data.map((_, i) => {
          const style = {
            ...span(at(run[i]), at(run[i + 1])),
            ...variables({ '--end': at(run[i]) }),
          };
          const way = wayOf(run[i], run[i + 1]);
          return (
            <li
              key={keys[i]}
              data-i={i}
              data-tone={way === 'down' ? 'quiet' : 1}
            >
              {nameOf(i, blank)}
              <div data-part='lane' aria-hidden='true' style={style}>
                {whole[i] && <i data-part='reach' data-fill='block' />}
              </div>
              <b data-way={way} style={style}>
                {whole[i] ? signed(Number(values[i]) - Number(then.values[i])) : DASH}
              </b>
            </li>
          );
        })}
        {total(later, sums[1], run[run.length - 1], false)}
      </ol>
    );
  };
  const signed = (step: number) =>
    !Number.isFinite(step) ? DASH : amounts.isShort(step)
      ? (
        <>
          <span aria-hidden='true'>
            {`${step > 0 ? '+' : '−'}${amounts.text(Math.abs(step))}`}
          </span>
          <span class='ns-plot-words'>{texts.signed(step)}</span>
        </>
      )
      : texts.signed(step);

  const slope = (blank: boolean): VNode => {
    const height = Math.max(HEIGHT, data.length * NAME);
    // A missing value has a dash beside the other one, and no line leads to it.
    const ends = [then.values, values].map((list) =>
      spreadOut(
        list.map((value, i) => place(value ?? values[i] ?? then.values[i] ?? from)),
        NAME / height,
      )
    );
    return (
      <>
        <div data-part='ends' aria-hidden='true'>
          <span>{earlier}</span>
          <span>{later}</span>
        </div>
        <ol data-part='slope' style={variables({ '--tall': height })}>
          {data.map((_, i) => {
            const [left, right] = [then.values[i], values[i]]
              .map((value) => value === null ? undefined : place(value));
            return (
              <li
                key={keys[i]}
                data-i={i}
                data-tone={wayOf(then.values[i], values[i]) === 'down' ? 'quiet' : 1}
                style={variables({
                  '--left': ends[0][i],
                  '--right': ends[1][i],
                })}
              >
                {left !== undefined && right !== undefined && (
                  <svg
                    viewBox='0 -1000 1000 1000'
                    preserveAspectRatio='none'
                    aria-hidden='true'
                  >
                    <path
                      d={`M0 ${round(-1000 * left, 1)}L1000 ${round(-1000 * right, 1)}`}
                      vector-effect='non-scaling-stroke'
                    />
                  </svg>
                )}
                {[left, right].map((y, x) =>
                  y !== undefined && (
                    <i
                      key={x}
                      data-part='dot'
                      style={variables({ '--x': x, '--y': y })}
                    />
                  )
                )}
                <p>{nameOf(i, blank)} {now(i)}</p>
                {before(i)}
              </li>
            );
          })}
        </ol>
      </>
    );
  };

  const fall = Math.max(0, -rangeOf(moves)[0]);
  const rise = Math.max(0, rangeOf(moves)[1]);
  const zero = between(0, -fall, rise);
  const marks = (i: number): VNode => {
    const [value, old] = [values[i], then.values[i]];
    const move = moves[i];
    return (
      <div data-part='lane' aria-hidden='true'>
        {form === 'change'
          ? move !== null && move !== 0 && (
            <i
              data-part='reach'
              data-fill={fillOf(move)}
              data-tone={move < 0 ? 'quiet' : 1}
              style={span(zero, between(move, -fall, rise))}
            />
          )
          : form === 'range'
          ? (
            <>
              {value !== null && old !== null && (
                <i data-part='reach' style={span(place(old), place(value))} />
              )}
              {old !== null && <i data-part='was' style={variables({ '--x': place(old) })} />}
              {value !== null && <i data-part='dot' style={variables({ '--x': place(value) })} />}
            </>
          )
          : [old, value].map((amount, n) =>
            amount !== null && (form !== 'pairs' || amount > 0) && (
              <i
                key={n}
                data-part={n ? 'reach' : 'old'}
                data-tone={n ? 1 : 'quiet'}
                data-dim={n ? undefined : true}
                data-fill={form === 'pairs' && !n ? 'start' : fillOf(amount)}
                style={span(place(0), place(amount))}
              />
            )
          )}
      </div>
    );
  };
  const list = (blank: boolean): VNode => (
    <>
      {form !== 'change' && (
        <Keys
          items={[
            {
              label: earlier,
              tone: 'quiet',
              kind: form === 'range' ? 'line' : undefined,
              dim: true,
            },
            { label: later },
          ]}
        />
      )}
      <ol
        data-part='rows'
        data-upright={form === 'columns' ? upright : undefined}
      >
        {data.map((_, i) => (
          <li key={keys[i]} data-i={i} data-tone='1'>
            {nameOf(i, blank)}
            {form === 'change'
              ? (
                <span class='ns-plot-words'>
                  {`${earlier} ${texts.full(then.raw[i])}, ${later} ${texts.full(raw[i])}`}
                </span>
              )
              : (
                <>
                  {form === 'pairs' ? before(i) : (
                    <span class='ns-plot-words'>
                      {words(earlier)}
                      {texts.full(then.raw[i])}
                    </span>
                  )}
                  {now(i)}
                </>
              )}
            {form !== 'pairs' && change(i)}
            {marks(i)}
          </li>
        ))}
      </ol>
    </>
  );
  const drawings: Partial<
    Record<FormOf<'compare'>, (blank: boolean) => VNode>
  > = {
    waterfall,
    slope,
  };
  return (
    <ChartFigure
      {...props}
      chart='compare'
      form={form}
      empty={[...values, ...then.values].every((value) => value === null)}
      content={[names, raw, then.raw]}
      style={variables({
        '--count': data.length + (form === 'waterfall' ? 2 : 0),
        '--zero': form === 'change' ? zero : place(0),
        '--digits': longestOf([...raw, ...then.raw].map(amounts.text)) + 1,
      })}
    >
      {drawings[form] ?? list}
    </ChartFigure>
  );
}
