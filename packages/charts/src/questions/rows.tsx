/**
 * `Rows` shows the parts of many things in one row each, or how far their values reach.
 *
 * @example
 * ```tsx
 * import { Rows } from '@netscript/charts/rows';
 *
 * interface Team {
 *   team: string;
 *   active: number;
 *   invited: number;
 * }
 *
 * export const Teams = (props: { teams: Team[] }) => (
 *   <Rows
 *     title='Members by team'
 *     data={props.teams}
 *     name='team'
 *     parts={[{ value: 'active', label: 'Active' }, { value: 'invited', label: 'Invited' }]}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { ROWS_ENGLISH } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure, Keys, RowName } from '../figure/chart-figure.tsx';
import { Levels } from '../figure/labels.tsx';
import { ValueDetails, ValueRows } from '../figure/value-rows.tsx';
import { logTicks } from '../model/axes/value-ticks.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import {
  longestOf,
  rangeOf,
  readFigureRows,
  readValues,
  totalOf,
  within,
} from '../model/figure-rows.ts';
import { levelPlaces } from '../model/label-places.ts';
import { useForm, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/rows.sheet.ts';

/**
 * One part of each row in {@link Rows}.
 *
 * @example
 * ```ts
 * import type { RowPart } from '@netscript/charts/rows';
 *
 * interface Team {
 *   team: string;
 *   active: number;
 * }
 * const active: RowPart<Team> = { value: 'active', label: 'Active' };
 * ```
 */
export interface RowPart<Row> {
  /** The value of the part: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** The name of the part. */
  readonly label: string;
}

/**
 * The properties of {@link Rows}.
 *
 * @example
 * ```ts
 * import type { RowsProps } from '@netscript/charts/rows';
 *
 * interface Route {
 *   route: string;
 *   p50: number;
 *   p99: number;
 * }
 * const chart: RowsProps<Route> = {
 *   title: 'Time to answer by route',
 *   data: [{ route: '/members', p50: 12, p99: 180 }],
 *   name: 'route',
 *   parts: [{ value: 'p50', label: 'p50' }, { value: 'p99', label: 'p99' }],
 *   form: 'steps',
 *   scale: 'log',
 *   max: 500,
 *   ticks: [10, 100, 500],
 * };
 * ```
 */
export interface RowsProps<Row> extends ChartProps {
  /** The rows in the order in which they stand. Two rows can have the same name. */
  readonly data: readonly Row[];
  /** The name of a row: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /**
   * The parts of each row from its start to its end. In the form `steps`, each value lies further
   * out than the one before, such as p50, p90 and p99.
   */
  readonly parts: readonly RowPart<Row>[];
  /**
   * The index of the part whose number stands at the end of a row. The total by default, and the
   * last part in the form `steps`.
   */
  readonly shown?: number;
  /** The scale ends here. A longer row is cut, and a gap in it says so. */
  readonly max?: number;
  /** The numbers above the rows. `share` has none. */
  readonly ticks?: readonly number[];
  /** `log` gives each power of ten the same room. Only for the form `steps`. */
  readonly scale?: 'linear' | 'log';
  /** The color of the rows that a reader should find first. */
  readonly focus?: (row: Row) => Tone | undefined;
  /** Where the name of a row leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'rows'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'rows'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.rows = ['stack', 'share', 'steps'];
/** The longest number at the end of a row. */
const LONGEST = 9;
/** A theme has this many colors, and one color has this many shades. */
const TONES = 8;
const SHADES = 4;

/**
 * Show what each row is made of, how its parts compare, or how far its values reach.
 *
 * @example
 * ```tsx
 * import { Rows } from '@netscript/charts/rows';
 *
 * interface Plan {
 *   plan: string;
 *   yearly: number;
 *   monthly: number;
 * }
 *
 * export const Plans = (props: { plans: Plan[] }) => (
 *   <Rows
 *     title='Members by plan'
 *     data={props.plans}
 *     name='plan'
 *     parts={[{ value: 'yearly', label: 'Yearly' }, { value: 'monthly', label: 'Monthly' }]}
 *     href={(row) => `/plans/${row.plan}`}
 *     form='share'
 *   />
 * );
 * ```
 *
 * @param props The rows, their parts and the form.
 * @returns A figure with the chart and a table of its values.
 */
export function Rows<Row>(props: RowsProps<Row>): ChartContent {
  const { title, data, parts, focus, href } = props;
  const form = useForm('rows', FORMS, props.form, props.suggest);
  const steps = form === 'steps';
  const log = steps && props.scale === 'log';
  const texts = useTexts(props);
  const amounts = amountsOf(texts, LONGEST);
  const messages = useMessages(ROWS_ENGLISH, props.messages);
  const { names, keys } = readFigureRows(data, props.name, () => null);
  const columns = parts.map(({ value }) => readValues(data, value));
  const values = data.map((_, i) => columns.map((column) => column.values[i]));
  const all = values.flat();
  // Parts of the highest value, because a sum of very large ones is no finite number.
  const [, highest] = rangeOf(all);
  const maxVal = Number.isFinite(props.max) && Number(props.max) > 0
    ? Number(props.max)
    : undefined;
  const scale = Math.max(highest, maxVal ?? 0);
  const sizes = values.map((row) =>
    row.map((value) => scale > 0 ? Math.max(value ?? 0, 0) / scale : 0)
  );
  const sums = sizes.map((row) => row.reduce((sum, size) => sum + size, 0));
  const ends = steps ? sizes.map((row) => rangeOf(row)[1]) : sums;
  const end = maxVal && scale > 0 ? maxVal / scale : rangeOf(ends)[1] || 1;

  const wanted = (props.ticks ?? []).filter((tick) => Number.isFinite(tick) && (!log || tick > 0));
  const known = all.filter((value): value is number => value !== null && value > 0);
  const logLow = known.length ? rangeOf(known)[0] : 1;
  const logHigh = maxVal ?? (known.length ? rangeOf(known)[1] : 10);
  const powers = log && known.length ? logTicks(logLow, logHigh) : [];
  const least = Math.max(
    Number.MIN_VALUE,
    wanted.length ? Math.min(...wanted) : powers[0] ?? logLow,
  );
  // One power of ten is the shortest scale that has two ends.
  const reach = Math.max(
    Math.log(Math.max(logHigh, least)) - Math.log(least),
    Math.LN10,
  );
  const atValue = (value: number) =>
    log
      ? value > 0 ? within((Math.log(value) - Math.log(least)) / reach) : 0
      : within((scale > 0 ? value / scale : 0) / end);
  const at = (size: number) => within(size / end);
  const ticks = form === 'share' || highest <= 0
    ? []
    : (props.ticks ? wanted : powers).filter((tick) =>
      log ? Math.log(tick) - Math.log(least) <= reach + 1e-9 : tick / scale <= end * (1 + 1e-9)
    );
  const levels = levelPlaces(texts.labels(ticks), ticks.map(atValue));
  const backwards = steps &&
    values.filter((row) =>
      row.some((value, j) => value !== null && j > 0 && value < Number(row[j - 1]))
    )
      .length;
  useProblems(
    title,
    () => [
      ...columns.map((column, j) => unreadableText(parts[j].label, column.raw, column.values)),
      negativeText('parts', all),
      props.scale === 'log' && !steps &&
      'Only the form steps can have a logarithmic scale. The parts of a sum need a linear one.',
      Boolean(backwards) &&
      `Rows with a step that is lower than the one before: ${backwards}. Such a step has no mark. ` +
        'Pass the parts in the order of their size.',
    ],
    [data, form, props.scale],
  );
  const shown = parts[props.shown ?? -1] ? props.shown : steps ? parts.length - 1 : undefined;
  const last = (i: number) => shown === undefined ? totalOf(values[i]) : columns[shown]?.raw[i];
  const label = shown === undefined ? messages.total : parts[shown]?.label ?? '';
  const toneOf = (part: number): Tone => part < TONES ? part + 1 as Tone : 'quiet';

  const lane = (i: number): VNode => {
    const own = focus?.(data[i]);
    let from = 0;
    const whole = form === 'share' ? sums[i] || 1 : undefined;
    let sum = 0;
    return (
      <div
        data-part='lane'
        data-cut={!whole && ends[i] > end * (1 + 1e-9) || undefined}
        aria-hidden='true'
      >
        {sizes[i].map((size, j) => {
          sum += size;
          const to = Math.max(
            from,
            whole
              ? within(sum / whole)
              : log
              ? atValue(Math.max(values[i][j] ?? 0, 0))
              : at(steps ? size : sum),
          );
          const part = { '--from': from, '--q': to - from };
          from = to;
          return part['--q'] > 0 && (
            <i
              key={j}
              data-part='reach'
              data-fill='block'
              data-tone={steps ? own ?? (focus ? 'quiet' : 1) : !j && own || toneOf(j)}
              data-dim={steps || undefined}
              data-step={steps ? Math.min(j, SHADES - 1) : undefined}
              style={variables(part)}
            />
          );
        })}
      </div>
    );
  };
  return (
    <ChartFigure
      {...props}
      chart='rows'
      form={form}
      empty={log ? !known.length : all.every((value) => value === null)}
      content={[names, columns.map(({ raw }) => raw)]}
      style={variables({
        '--digits': longestOf([
          label,
          ...data.map((_, i) => amounts.text(last(i))),
        ]),
      })}
      after={(id) => (
        <ValueDetails id={id} label={messages.table}>
          <ValueRows
            heads={[
              messages.name,
              ...parts.map((part) => part.label),
              ...steps ? [] : [messages.total],
            ]}
            rows={data.map((_, i) => ({
              key: keys[i],
              name: <bdi>{names[i]}</bdi>,
              cells: [
                ...columns.map(({ raw }) => raw[i]),
                ...steps ? [] : [totalOf(values[i])],
              ].map(texts.full),
            }))}
            missing={messages.missing}
          />
        </ValueDetails>
      )}
    >
      {(blank) => (
        <>
          <Keys
            items={parts.map(({ label }, j) =>
              steps
                ? {
                  label,
                  tone: focus ? 'quiet' : 1,
                  step: Math.min(j, SHADES - 1),
                }
                : { label, tone: toneOf(j) }
            )}
          />
          <div data-part='scale' data-levels={levels.length > 0 || undefined}>
            <small data-part='end' aria-hidden='true'>
              <bdi>{label}</bdi>
            </small>
            {levels.length > 0 && <Levels labels={levels} />}
            <ol data-part='rows'>
              {data.map((row, i) => (
                <li
                  key={keys[i]}
                  data-i={i}
                  data-focus={focus?.(row) !== undefined &&
                      focus(row) !== 'quiet' || undefined}
                >
                  <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
                  {lane(i)}
                  <b>
                    <span class='ns-plot-words'>{`${label} `}</span>
                    {amounts.show(last(i))}
                  </b>
                </li>
              ))}
            </ol>
          </div>
        </>
      )}
    </ChartFigure>
  );
}
