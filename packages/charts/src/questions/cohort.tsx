/**
 * `Cohort` shows who comes back: one row for each group that started together, and one column for
 * each period after it.
 *
 * @example
 * ```tsx
 * import { Cohort } from '@netscript/charts/cohort';
 *
 * interface Return {
 *   start: string;
 *   week: string;
 *   active: number;
 * }
 *
 * export const Returns = (props: { rows: Return[] }) => (
 *   <Cohort
 *     title='Members who come back'
 *     data={props.rows}
 *     row='start'
 *     column='week'
 *     value='active'
 *     format={{ style: 'percent' }}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import type { ChartContent } from '../domain/content.ts';
import { TABLE_ENGLISH } from '../domain/messages.ts';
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
import { valueTicks } from '../model/axes/value-ticks.ts';
import { between, longestOf, rangeOf } from '../model/figure-rows.ts';
import { namePlaces, spreadOut } from '../model/label-places.ts';
import { linePath } from '../model/path.ts';
import { useCurve, useForm, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import '../styles/cohort.sheet.ts';

/**
 * The properties of {@link Cohort}.
 *
 * @example
 * ```ts
 * import type { CohortProps } from '@netscript/charts/cohort';
 *
 * interface Return {
 *   start: string;
 *   week: string;
 *   active: number;
 * }
 * const chart: CohortProps<Return> = {
 *   title: 'Members who come back',
 *   data: [
 *     { start: '4 May', week: 'Start', active: 1 },
 *     { start: '4 May', week: 'Week 1', active: 0.62 },
 *   ],
 *   row: 'start',
 *   column: 'week',
 *   value: 'active',
 *   format: { style: 'percent' },
 *   form: 'lines',
 * };
 * ```
 */
export interface CohortProps<Row> extends ChartProps {
  /** One row for each value. The groups and the periods keep the order in which they occur. */
  readonly data: readonly Row[];
  /** The name of a group: a column with text, or a function. */
  readonly row: RowName<Row>;
  /** The name of a period: a column with text, or a function. */
  readonly column: RowName<Row>;
  /** The size of a group in a period: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** `false` leaves the numbers out of `cells` and `dots`. The table below has them then. */
  readonly values?: boolean;
  /** Names every nth period where the names stand along an edge. A small number can grow. */
  readonly every?: number;
  /** The value with the lightest color in `cells`. Zero by default. */
  readonly from?: number;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'cohort'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'cohort'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.cohort = ['cells', 'dots', 'lines', 'bars', 'table', 'units'];
/** The groups whose line has the full color, counted from the newest one. */
const NEWEST = 2;
/** The height of the lines and of a name beside them, in rem. */
const HEIGHT = 12;
const NAME = 1.125;

/** One line for each group, with its name at the end. */
function Lines({ view, every }: { readonly view: MatrixView; readonly every?: number }): VNode {
  const { matrix: { rows, columns, values }, texts } = view;
  const curve = useCurve();
  const [low, high] = rangeOf(values.flat());
  // Equal values lie in the middle of an axis around them.
  const ticks = valueTicks(low, high > low ? high : low + Math.max(Math.abs(low) * 0.1, 1e-9));
  const y = (value: number) => between(value, ticks[0], ticks[ticks.length - 1]);
  const x = (column: number) => columns.length > 1 ? column / (columns.length - 1) : 0.5;
  const height = Math.max(HEIGHT, rows.length * NAME);
  const ends = values.map((cells) => cells.findLastIndex((value) => value !== null));
  const drawn = rows.map((_, i) => i).filter((i) => ends[i] >= 0);
  const last = drawn.map((i) => y(Number(values[i][ends[i]])));
  const places = spreadOut(last, NAME / height);
  const levels = texts.labels(ticks);
  return (
    <div
      data-part='lines'
      aria-hidden='true'
      style={variables({ '--digits': longestOf(levels), '--tall': height })}
    >
      <div data-part='field'>
        {ticks.map((tick, i) => (
          <span key={i} data-part='level' style={variables({ '--y': y(tick) })}>
            <bdi>{levels[i]}</bdi>
          </span>
        ))}
        {drawn.map((i, n) => {
          const at = { '--x': x(ends[i]), '--y': last[n] };
          const [left, from, to] = [at['--x'], -at['--y'], -places[n]].map((part) =>
            Math.round(part * 1000)
          );
          return (
            <div key={rows[i]} data-i={i} data-tone={i < rows.length - NEWEST ? 'quiet' : 1}>
              <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none'>
                {left < 1000 && (
                  <path
                    data-part='leader'
                    d={`M${left} ${from}L1000 ${to}`}
                    vector-effect='non-scaling-stroke'
                  />
                )}
                <path
                  d={linePath(
                    columns.map((_, j) => x(j)),
                    values[i].map((value) => value === null ? null : y(value)),
                    { curve },
                  )}
                  vector-effect='non-scaling-stroke'
                />
              </svg>
              <i data-part='dot' style={variables(at)} />
              <span data-part='name' style={variables({ '--y': places[n] })}>
                <bdi>{rows[i]}</bdi>
              </span>
            </div>
          );
        })}
      </div>
      <Along
        labels={namePlaces(
          columns.map(({ name }) => name),
          columns.map((_, j) => x(j)),
          every,
          // The numbers, the names of the groups, and half a label that moves in at the end.
          longestOf(levels) * 7 + Math.min(longestOf(rows) * 7, 80) + 40,
        )}
      />
    </div>
  );
}

/**
 * Show how much of each group comes back in every period after its start.
 *
 * @example
 * ```tsx
 * import { Cohort } from '@netscript/charts/cohort';
 *
 * interface Return {
 *   start: Date;
 *   week: number;
 *   members: number;
 * }
 *
 * export const Returns = (props: { rows: Return[] }) => (
 *   <Cohort
 *     title='Members who come back'
 *     data={props.rows}
 *     row={(row) => row.start.toISOString().slice(0, 10)}
 *     column={(row) => `Week ${row.week}`}
 *     value='members'
 *     form='bars'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Cohort<Row>(props: CohortProps<Row>): ChartContent {
  const form = useForm('cohort', FORMS, props.form, props.suggest);
  const messages = useMessages(TABLE_ENGLISH, props.messages);
  const view = useMatrix(props, {
    repeats: false,
    amounts: form !== 'lines' && !(form === 'cells' && Number(props.from) < 0),
  });
  const { rows, columns, raw, values } = view.matrix;
  const numbers = form !== 'lines' &&
    (props.values !== false || form !== 'cells' && form !== 'dots');
  return (
    <ChartFigure
      {...props}
      chart='cohort'
      form={form}
      empty={values.flat().every((value) => value === null)}
      content={[rows, columns, raw]}
      style={view.style}
      after={numbers && hasAllDigits(view)
        ? undefined
        : (id) => <MatrixValues view={view} id={id} messages={messages} />}
    >
      {(blank, id) =>
        form === 'lines' ? <Lines view={view} every={props.every} /> : (
          <MatrixTable
            view={view}
            form={form}
            numbers={numbers}
            strong={(_, column) => !column}
            id={id}
            blank={blank}
          />
        )}
    </ChartFigure>
  );
}
