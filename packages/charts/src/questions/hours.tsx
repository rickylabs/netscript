/**
 * `Hours` shows when something happens, such as the sign-ins of every hour on every day of a week.
 *
 * @example
 * ```tsx
 * import { Hours } from '@netscript/charts/hours';
 *
 * interface Hour {
 *   day: string;
 *   hour: string;
 *   signIns: number;
 * }
 *
 * export const SignIns = (props: { hours: Hour[] }) => (
 *   <Hours title='Sign-ins by hour' data={props.hours} row='day' column='hour' value='signIns' />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import type { ChartContent } from '../domain/content.ts';
import { fill, HOURS_ENGLISH, type HoursMessages } from '../domain/messages.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName } from '../domain/rows.ts';
import { ChartFigure } from '../figure/chart-figure.tsx';
import { Along } from '../figure/labels.tsx';
import {
  hasAllDigits,
  MatrixTable,
  MatrixValues,
  type MatrixView,
  useMatrix,
} from '../figure/matrix-table.tsx';
import { between, totalOf } from '../model/figure-rows.ts';
import { linePath, round } from '../model/path.ts';
import { useCurve, useForm, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import '../styles/hours.sheet.ts';

/**
 * The properties of {@link Hours}.
 *
 * @example
 * ```ts
 * import type { HoursProps } from '@netscript/charts/hours';
 *
 * interface Hour {
 *   day: string;
 *   hour: string;
 *   signIns: number;
 * }
 * const chart: HoursProps<Hour> = {
 *   title: 'Sign-ins by hour',
 *   data: [
 *     { day: 'Mon', hour: '08:00', signIns: 84 },
 *     { day: 'Mon', hour: '09:00', signIns: 131 },
 *   ],
 *   row: 'day',
 *   column: 'hour',
 *   value: 'signIns',
 *   every: 6,
 *   form: 'clock',
 * };
 * ```
 */
export interface HoursProps<Row> extends ChartProps {
  /**
   * One row for each value. The days and the hours keep the order in which they occur. An hour that
   * occurs twice on one day, because the clocks change, has two places next to each other.
   */
  readonly data: readonly Row[];
  /** The name of a day: a column with text, or a function. */
  readonly row: RowName<Row>;
  /** The name of an hour: a column with text, or a function. */
  readonly column: RowName<Row>;
  /** The value of an hour: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** Writes the numbers into `cells` and `dots`. Without it, the table below has them. */
  readonly values?: boolean;
  /** Names every nth hour. A number that gives the names too little room can grow. */
  readonly every?: number;
  /** The value with the lightest color. Zero by default. */
  readonly from?: number;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'hours'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'hours'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.hours = ['cells', 'dots', 'waves', 'profile', 'sheet', 'clock'];
/** The forms that show a value as a color. */
const TINTED: readonly string[] = ['cells', 'sheet', 'clock'];
/** The highest values beside a clock, and the names around it. */
const BEST = 5;
const QUARTERS = 4;

interface PartProps {
  readonly view: MatrixView;
  readonly messages: HoursMessages;
}

/** One wave for each row. */
function Waves({ view }: PartProps): VNode {
  const { matrix: { rows, columns, values, peak }, labels, part } = view;
  const curve = useCurve();
  const count = columns.length;
  const u = [0, ...columns.map((_, i) => (i + 0.5) / count), 1];
  return (
    <div data-part='waves' aria-hidden='true'>
      <ol data-part='rows'>
        {rows.map((name, i) => {
          const own = values[i].map((value) => value === null ? null : part(value));
          // A wave rises from its edges, so it starts a little lower than its first value.
          const edge = (value: number | null) => value === null ? null : value * 0.8;
          const v = [edge(own[0]), ...own, edge(own[count - 1])];
          return (
            <li key={name} data-i={i} data-tone='1' data-peak={peak?.[0] === i || undefined}>
              <span data-part='name'>
                <bdi>{name}</bdi>
              </span>
              <div data-part='field'>
                <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none'>
                  <path data-part='under' d={linePath(u, v, { curve, base: 0 })} />
                  <path d={linePath(u, v, { curve })} vector-effect='non-scaling-stroke' />
                </svg>
                {peak?.[0] === i && (
                  <i data-part='dot' style={variables({ '--x': u[peak[1] + 1], '--y': 1 })} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <Along labels={labels} />
    </div>
  );
}

/** The sums of the hours above the sums of the days. */
function Profile({ view, messages }: PartProps): VNode {
  const { matrix: { rows, columns, values }, labels, amounts } = view;
  const unit = values.flat().reduce<number>(
    (high, value) => value !== null ? Math.max(high, Math.abs(value)) : high,
    0,
  ) || 1;
  const list = (
    up: boolean,
    names: readonly string[],
    groups: readonly (readonly (number | null)[])[],
  ) => {
    const sums = groups.map(totalOf);
    const scaled = groups.map((group, i) =>
      sums[i] !== null
        ? sums[i] / unit
        : group.reduce((sum: number, value) => sum + (value ?? 0) / unit, 0)
    );
    const most = scaled.reduce((high, sum) => Math.max(high, sum), 0);
    return (
      <div data-part='profile' data-axis={up ? 'up' : 'end'}>
        <small>{up ? messages.byColumn : messages.byRow}</small>
        <ol data-part={up ? 'bars' : 'rows'}>
          {names.map((name, i) => {
            const part = most > 0 ? between(scaled[i], 0, most) : 0;
            const peak = part === 1 || undefined;
            return (
              <li
                key={i}
                data-i={i}
                data-tone='1'
                data-peak={peak}
                style={variables({ '--from': 0, '--q': part })}
              >
                {!up && (
                  <span data-part='name'>
                    <bdi>{name}</bdi>
                  </span>
                )}
                <div data-part='lane'>
                  {part > 0 && (
                    <i
                      data-part='reach'
                      data-fill={up ? 'up' : 'end'}
                      data-dim={!peak || undefined}
                    />
                  )}
                </div>
                {(!up || peak) && <b>{amounts.text(sums[i])}</b>}
              </li>
            );
          })}
        </ol>
        {up && <Along labels={labels} />}
      </div>
    );
  };
  return (
    <div data-part='profiles' aria-hidden='true'>
      {list(
        true,
        columns.map(({ name }) => name),
        columns.map((_, j) => values.map((cells) => cells[j])),
      )}
      {list(false, rows, values)}
    </div>
  );
}

/** A point of the clock, in a box of 100 by 100. The angle starts at the top. */
const pointAt = (radius: number, turn: number) =>
  [Math.sin(turn), -Math.cos(turn)].map((part) => round(50 + part * radius, 2)).join(' ');

/** One ring for each row, with the first hour at the top, and a list of the highest values. */
function Clock({ view, messages }: PartProps): VNode {
  const { matrix: { rows, columns, raw, values, peak }, amounts, part, tint } = view;
  const hole = 15;
  const ring = (48 - hole) / rows.length;
  const turn = 2 * Math.PI / columns.length;
  const gap = Math.min(0.035, turn * 0.2);
  const edge = Math.min(0.25, ring * 0.2);
  const cell = (row: number, column: number) => {
    const [from, to] = [column * turn + gap / 2, (column + 1) * turn - gap / 2];
    const [near, far] = [hole + row * ring + edge, hole + (row + 1) * ring - edge];
    const large = to - from > Math.PI ? 1 : 0;
    const arc = (radius: number, sweep: number) =>
      `A${round(radius, 2)} ${round(radius, 2)} 0 ${large} ${sweep} `;
    return `M${pointAt(far, from)}${arc(far, 1)}${pointAt(far, to)}L${pointAt(near, to)}` +
      `${arc(near, 0)}${pointAt(near, from)}Z`;
  };
  const quarters = new Set(
    Array.from({ length: QUARTERS }, (_, i) => Math.floor(i * columns.length / QUARTERS)),
  );
  const best = values.flatMap((cells, i) => cells.map((value, j) => ({ value, i, j })))
    .filter(({ value }) => value !== null)
    .sort((a, b) => Number(b.value) - Number(a.value)).slice(0, BEST);
  return (
    <>
      <div data-part='clock' aria-hidden='true'>
        <svg viewBox='0 0 100 100'>
          {values.flatMap((cells, i) =>
            cells.map((value, j) => (
              <path
                key={`${i} ${j}`}
                data-tint={tint(value)}
                data-peak={peak?.[0] === i && peak[1] === j || undefined}
                d={cell(i, j)}
              />
            ))
          )}
        </svg>
        {columns.length > 0 &&
          [...quarters].map((column) => (
            <span key={column} style={variables({ '--turn': column / columns.length })}>
              <bdi>{columns[column].name}</bdi>
            </span>
          ))}
      </div>
      <div data-part='best'>
        <small>{messages.busiest}</small>
        <ol data-part='rows'>
          {best.map(({ value, i, j }, n) => (
            <li
              key={`${i} ${j}`}
              data-i={n}
              data-tone='1'
              style={variables({ '--from': 0, '--q': part(value) })}
            >
              <span data-part='name'>
                <bdi>{`${rows[i]} ${columns[j].name}`}</bdi>
              </span>
              <div data-part='lane' aria-hidden='true'>
                {part(value) > 0 && (
                  <i data-part='reach' data-fill='end' data-dim={n > 0 || undefined} />
                )}
              </div>
              <b>{amounts.show(raw[i][j])}</b>
            </li>
          ))}
        </ol>
        {rows.length > 1 && (
          <small>
            {fill(messages.rings, { first: rows[0], last: rows[rows.length - 1] })}
          </small>
        )}
      </div>
    </>
  );
}

/**
 * Show at which hours of which days something happens.
 *
 * @example
 * ```tsx
 * import { Hours } from '@netscript/charts/hours';
 *
 * interface Hour {
 *   at: Date;
 *   signIns: number;
 * }
 *
 * const part = (options: Intl.DateTimeFormatOptions) => {
 *   const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', ...options });
 *   return (row: Hour) => format.format(row.at);
 * };
 *
 * export const SignIns = (props: { hours: Hour[] }) => (
 *   <Hours
 *     title='Sign-ins by hour'
 *     data={props.hours}
 *     row={part({ weekday: 'short', day: 'numeric' })}
 *     column={part({ hour: '2-digit', minute: '2-digit' })}
 *     value='signIns'
 *     form='waves'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Hours<Row>(props: HoursProps<Row>): ChartContent {
  const form = useForm('hours', FORMS, props.form, props.suggest);
  const messages = useMessages(HOURS_ENGLISH, props.messages);
  const view = useMatrix(props, {
    repeats: true,
    amounts: !(TINTED.includes(form) && Number(props.from) < 0),
  });
  const { rows, columns, raw, values, peak } = view.matrix;
  const sheet = form === 'sheet';
  const table = form === 'cells' || form === 'dots' || sheet;
  const numbers = sheet || table && Boolean(props.values);
  const Part = form === 'waves' ? Waves : form === 'profile' ? Profile : Clock;
  return (
    <ChartFigure
      {...props}
      chart='hours'
      form={form}
      empty={values.flat().every((value) => value === null)}
      content={[rows, columns, raw]}
      style={view.style}
      after={numbers && hasAllDigits(view)
        ? undefined
        : (id) => <MatrixValues view={view} id={id} messages={messages} total={messages.total} />}
    >
      {(blank, id) =>
        table
          ? (
            <MatrixTable
              view={view}
              form={form}
              numbers={numbers}
              strong={(row, column) => peak?.[0] === row && peak[1] === column}
              id={id}
              blank={blank}
              total={sheet ? messages.total : undefined}
            />
          )
          : <Part view={view} messages={messages} />}
    </ChartFigure>
  );
}
