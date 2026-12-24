/**
 * `Ranking` shows which row comes first, in one of nine forms.
 *
 * @example
 * ```tsx
 * import { Ranking } from '@netscript/charts/ranking';
 *
 * interface Team {
 *   team: string;
 *   members: number;
 * }
 *
 * export const Teams = (props: { teams: Team[] }) => (
 *   <Ranking title='Members by team' data={props.teams} name='team' value='members' />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import { useState } from 'preact/hooks';
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { fill, RANKING_ENGLISH } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { Amount, RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { readNumber } from '../domain/rows.ts';
import { ChartFigure, Keys, RowName } from '../figure/chart-figure.tsx';
import { Line } from '../figure/line.tsx';
import { changeText, DASH } from '../model/axes/number-texts.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { readFigureRows, readValues, sumOf, within } from '../model/figure-rows.ts';
import { lastOrder, placePath, placesOf } from '../model/places.ts';
import { useAwake } from '../runtime/environment.ts';
import { useCurve, useFormWithData, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/trend.sheet.ts';
import '../styles/ranking.sheet.ts';

/**
 * The properties of {@link Ranking}.
 *
 * @example
 * ```ts
 * import type { RankingProps } from '@netscript/charts/ranking';
 *
 * interface Team {
 *   team: string;
 *   members: number;
 *   yearBefore: number;
 * }
 * const chart: RankingProps<Team> = {
 *   title: 'Members by team',
 *   data: [{ team: 'Support', members: 42, yearBefore: 35 }],
 *   name: 'team',
 *   value: 'members',
 *   before: 'yearBefore',
 *   labels: ['Last year', 'This year'],
 *   form: 'table',
 * };
 * ```
 */
export interface RankingProps<Row> extends ChartProps {
  /** The rows in the order in which they stand. Two rows can have the same name. */
  readonly data: readonly Row[];
  /** The name of a row: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** The value of a row: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** The value at an earlier moment. The forms `range` and `table` need it. */
  readonly before?: RowAmount<Row>;
  /** The values of a row over time, the oldest first. The forms `bump` and `trends` need it. */
  readonly history?: (row: Row) => readonly (Amount | null)[];
  /**
   * A lower value of the same measure, drawn darker inside the bar, such as the paid part of an
   * amount.
   */
  readonly sure?: RowAmount<Row>;
  /** The names of `value` and `sure`, for the key above the bars. */
  readonly keys?: readonly [value: string, sure: string];
  /**
   * The names of the two moments, the earlier one first. The form `trends` writes them below its
   * lines.
   */
  readonly labels?: readonly [before: string, now: string];
  /** The color of the rows that a reader should find first. Rows without one become quiet. */
  readonly focus?: (row: Row) => Tone | undefined;
  /** The text of a button that lets the bars grow again. It stands in an island. */
  readonly replay?: string;
  /** Where the name of a row leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'ranking'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'ranking'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.ranking = [
  'bars',
  'line',
  'range',
  'bump',
  'trends',
  'table',
  'numbers',
  'units',
  'rings',
];
/** The forms that need more than a value, and what they need. */
const NEEDS: Partial<Record<FormOf<'ranking'>, 'before' | 'history'>> = {
  range: 'before',
  table: 'before',
  bump: 'history',
  trends: 'history',
};
/** The rings that fit into each other. The theme has as many colors. */
const RINGS = 8;

/**
 * Show the rows of a list against each other. Every row has its name and its value as text.
 *
 * @example
 * ```tsx
 * import { Ranking } from '@netscript/charts/ranking';
 *
 * interface Team {
 *   team: string;
 *   members: number;
 *   weeks: number[];
 * }
 *
 * export const Teams = (props: { teams: Team[] }) => (
 *   <Ranking
 *     title='Members by team'
 *     data={props.teams}
 *     name='team'
 *     value='members'
 *     history={(row) => row.weeks}
 *     labels={['Six weeks ago', 'Now']}
 *     focus={(row) => row.team === 'Support' ? 1 : undefined}
 *     form='bump'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Ranking<Row>(props: RankingProps<Row>): ChartContent {
  const { title, data, focus, href, replay } = props;
  const lacks = (form: FormOf<'ranking'>) => form in NEEDS && !props[NEEDS[form]!];
  const wish = useFormWithData('ranking', FORMS, lacks, props.form, props.suggest);
  const form = lacks(wish) ? 'bars' : wish;
  const texts = useTexts(props);
  const messages = useMessages(RANKING_ENGLISH, props.messages);
  const curve = useCurve();
  const awake = useAwake();
  const [run, setRun] = useState(0);
  const [earlier, later] = props.labels ?? [messages.before, messages.now];

  const { names, keys, raw, values } = readFigureRows(data, props.name, props.value);
  const before = props.before && readValues(data, props.before);
  const sure = props.sure && readValues(data, props.sure);
  const rawHistories = data.map((row) => props.history?.(row) ?? []);
  const histories = rawHistories.map((history) => history.map(readNumber));
  // Dots and rings only show amounts.
  const amounts = form === 'units' || form === 'rings';
  useProblems(
    title,
    () => [
      unreadableText('value', raw, values),
      amounts && negativeText('value', values),
      before && unreadableText('before', before.raw, before.values),
      sure && unreadableText('sure', sure.raw, sure.values),
      unreadableText('history', rawHistories.flat(), histories.flat()),
    ],
    [data, amounts],
  );

  const known = [...values, ...form === 'range' ? before!.values : []]
    .filter((value) => value !== null);
  const high = Math.max(0, ...known);
  const lowest = Math.min(...known);
  // A bar shows an amount, so its scale holds zero. Between two dots only the distance counts.
  const low = form === 'range' && lowest > 0 ? lowest * 0.6 : amounts ? 0 : Math.min(0, lowest);
  const place = (value: number) => high > low ? (value - low) / (high - low) : 0;
  const barOf = (value: number, start: number) => {
    const ends = [place(start), place(value)];
    return variables({ '--from': Math.min(...ends), '--q': Math.abs(ends[1] - ends[0]) });
  };

  const toneOf = (row: number): Tone => focus ? focus(data[row]) ?? 'quiet' : 1;
  const manyTones = (row: number, most: number) =>
    focus ? toneOf(row) : row < most ? row + 1 : 'quiet';
  const change = (then: number | null, now: number | null) => (
    <em
      data-way={then === null || now === null
        ? undefined
        : now > then
        ? 'up'
        : now < then
        ? 'down'
        : undefined}
    >
      <bdi>{changeText(then, now, texts.locale) ?? DASH}</bdi>
    </em>
  );
  /** What only the drawing shows, for a screen reader. */
  const words = (text: string) => <span class='ns-plot-words'>{` ${text}`}</span>;
  const wordsOf = (row: number) => [
    form === 'range' && words(`${earlier} ${texts.full(before!.raw[row])}`),
    sure && form !== 'range' && words(`${props.keys?.[1] ?? ''} ${texts.full(sure.raw[row])}`),
    NEEDS[form] === 'history' &&
    words(`${earlier} – ${later}: ${rawHistories[row].map(texts.full).join(', ')}`),
  ];

  const table = (blank: boolean): VNode => {
    const cells = (then: unknown, now: unknown) => (
      <>
        <td data-part='before'>{texts.full(then)}</td>
        <td>
          <b>{texts.full(now)}</b>
        </td>
        <td>{change(readNumber(then), readNumber(now))}</td>
      </>
    );
    // The sum of a column without any value is not zero.
    const total = (list: readonly (number | null)[]) =>
      list.some((value) => value !== null) ? sumOf(list) : null;
    return (
      <table data-part='ranks'>
        <thead>
          <tr>
            {[messages.name, earlier, later, messages.change].map((head, i) => (
              <th key={i} scope='col'>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={keys[i]} data-i={i} data-tone={toneOf(i)}>
              <th scope='row'>
                <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
              </th>
              {cells(before!.raw[i], raw[i])}
            </tr>
          ))}
        </tbody>
        {messages.all && (
          <tfoot>
            <tr>
              <th scope='row'>{fill(messages.all, { count: texts.count(data.length) })}</th>
              {cells(total(before!.values), total(values))}
            </tr>
          </tfoot>
        )}
      </table>
    );
  };

  const bump = (blank: boolean): VNode => {
    const places = placesOf(histories);
    const y = (at: number) => (at + 0.5) / data.length;
    return (
      <div data-part='bump' style={variables({ '--rows': data.length })}>
        <div data-part='ends' aria-hidden='true'>
          <span>{earlier}</span>
          <span>{later}</span>
        </div>
        <div data-part='field' aria-hidden='true'>
          {places.map((row, i) => (
            <div key={keys[i]} data-i={i} data-tone={manyTones(i, 3)}>
              <svg viewBox='0 0 1000 1000' preserveAspectRatio='none'>
                <path d={placePath(row, data.length)} vector-effect='non-scaling-stroke' />
              </svg>
              {row.map((at, moment) =>
                at !== null && (
                  <i
                    key={moment}
                    data-part='dot'
                    data-end={moment === row.length - 1 || undefined}
                    style={variables({
                      '--x': row.length > 1 ? moment / (row.length - 1) : 0.5,
                      '--y': 1 - y(at),
                    })}
                  />
                )
              )}
            </div>
          ))}
        </div>
        <ol data-part='rows'>
          {lastOrder(places).map((i) => (
            <li key={keys[i]} data-i={i} data-tone={manyTones(i, 3)}>
              <RowName href={href?.(data[i])} blank={blank}>{names[i]}</RowName>
              <b>{texts.full(raw[i])}</b>
              {wordsOf(i)}
            </li>
          ))}
        </ol>
      </div>
    );
  };

  const rings = (blank: boolean): VNode => (
    <>
      <div
        data-part='rings'
        aria-hidden='true'
        style={variables({ '--count': Math.min(data.length, RINGS) })}
      >
        {values.slice(0, RINGS).map((value, i) => (
          <div
            key={keys[i]}
            data-i={i}
            data-tone={manyTones(i, RINGS)}
            style={variables({ '--i': i })}
          >
            <i data-part='track' data-shape='arc' style={variables({ '--from': 0, '--q': 1 })} />
            <i
              data-shape='arc'
              hidden={!((value ?? 0) > 0)}
              style={variables({ '--from': 0, '--q': high && within((value ?? 0) / high) })}
            />
          </div>
        ))}
      </div>
      <ol data-part='items'>
        {data.map((row, i) => (
          <li key={keys[i]} data-i={i} data-tone={i < RINGS ? manyTones(i, RINGS) : 'quiet'}>
            <i data-part='swatch' />
            <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
            <b>{texts.full(raw[i])}</b>
          </li>
        ))}
      </ol>
    </>
  );

  /** The bar, the dots or the line between a name and its value. */
  const lane = (i: number): VNode => {
    const value = values[i];
    const then = form === 'range' ? before!.values[i] : null;
    const mark = form === 'units'
      ? { 'data-shape': 'dots' }
      : { 'data-fill': value !== null && value < 0 ? 'start' : 'end' };
    const drawn = value !== null && (value > 0 || form !== 'units') &&
      (form !== 'range' || then !== null);
    // The darker part never reaches beyond its bar.
    const inner = form === 'range' ? 0 : Math.min(sure?.values[i] ?? 0, value ?? 0);
    return (
      <div data-part='lane' aria-hidden='true'>
        {value === null && <i data-part='gap' />}
        {drawn && (
          <i
            data-part='reach'
            {...mark}
            data-dim={form === 'bars' && !focus && i > 0 || form === 'units' && Boolean(sure) ||
              undefined}
            style={barOf(value, then ?? 0)}
          />
        )}
        {inner > 0 && <i data-part='sure' {...mark} style={barOf(inner, 0)} />}
        {then !== null && <i data-part='was' style={variables({ '--x': place(then) })} />}
        {form === 'range' && value !== null && (
          <i data-part='dot' style={variables({ '--x': place(value) })} />
        )}
      </div>
    );
  };
  const list = (blank: boolean): VNode => (
    <>
      {form === 'range' && (
        <Keys items={[{ label: earlier, kind: 'line', tone: 'quiet' }, { label: later }]} />
      )}
      {sure && props.keys && form !== 'range' && (
        <Keys items={[{ label: props.keys[1] }, { label: props.keys[0], dim: true }]} />
      )}
      <ol key={run} data-part='rows' data-run={run || undefined}>
        {data.map((row, i) => (
          <li
            key={keys[i]}
            data-i={i}
            data-tone={toneOf(i)}
            data-focus={focus && toneOf(i) !== 'quiet' || undefined}
          >
            {form === 'numbers' && <i data-part='place' aria-hidden='true'>{texts.count(i + 1)}</i>}
            <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
            {form === 'trends'
              ? (
                <span
                  class='ns-plot'
                  data-chart='trend'
                  data-form='area'
                  data-tone={toneOf(i)}
                  aria-hidden='true'
                >
                  <Line values={histories[i]} curve={curve} area />
                </span>
              )
              : form !== 'numbers' && lane(i)}
            <b>{texts.full(raw[i])}</b>
            {form === 'trends' && before && change(before.values[i], values[i])}
            {wordsOf(i)}
          </li>
        ))}
        {form === 'trends' && props.labels && !blank && (
          <li data-part='ends' aria-hidden='true'>
            <div>
              <span>{earlier}</span>
              <span>{later}</span>
            </div>
          </li>
        )}
      </ol>
    </>
  );
  const drawings: Partial<Record<FormOf<'ranking'>, (blank: boolean) => VNode>> = {
    table,
    bump,
    rings,
  };
  return (
    <ChartFigure
      {...props}
      chart='ranking'
      form={form}
      empty={values.every((value) => value === null)}
      content={[names, raw]}
      actions={replay && awake
        ? (
          <>
            {props.actions}
            <button type='button' data-part='replay' onClick={() => setRun(run + 1)}>
              {replay}
            </button>
          </>
        )
        : props.actions}
    >
      {drawings[form] ?? list}
    </ChartFigure>
  );
}
