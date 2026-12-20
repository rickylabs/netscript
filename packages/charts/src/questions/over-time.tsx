/**
 * `OverTime` shows how a measure changes over time, in one of twelve forms.
 *
 * @example
 * ```tsx
 * import { OverTime } from '@netscript/charts/over-time';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 *
 * export const Invitations = (props: { days: Day[] }) => (
 *   <OverTime
 *     title='Invitations'
 *     data={props.days}
 *     x='day'
 *     y='invitations'
 *     label='Sent'
 *     goal={{ value: 40, label: 'Goal 40' }}
 *     timeZone='Europe/Zurich'
 *   />
 * );
 * ```
 *
 * @module
 */
import type { VNode } from 'preact';
import { useMemo } from 'preact/hooks';
import { createChart } from '../axis/create-chart.ts';
import { Between } from '../axis/marks/between.tsx';
import { Brush } from '../axis/marks/brush.tsx';
import { Groups } from '../axis/marks/groups.tsx';
import { Strip } from '../axis/marks/strip.tsx';
import type { ChartContent } from '../domain/content.ts';
import type { GroupsProps } from '../domain/marks.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps, RootProps } from '../domain/root.ts';
import { type LooseRow, type NumberColumn, readAmount } from '../domain/rows.ts';
import { laterHalf } from '../model/rows.ts';
import { useForm, useSharedSettings } from '../runtime/settings.ts';
import '../styles/over-time.sheet.ts';

/**
 * A column with its name.
 *
 * @example
 * ```ts
 * import type { Measure } from '@netscript/charts/over-time';
 *
 * const before: Measure<{ monthBefore: number }> = { y: 'monthBefore', label: 'Month before' };
 * ```
 */
export interface Measure<Row> {
  /** The column with the values. */
  readonly y: NumberColumn<Row>;
  /** The name in the legend, the readout and the table. */
  readonly label: string;
}

/**
 * The properties of {@link OverTime}.
 *
 * @example
 * ```ts
 * import type { OverTimeProps } from '@netscript/charts/over-time';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const chart: OverTimeProps<Day> = {
 *   title: 'Invitations',
 *   data: [{ day: new Date('2026-05-12'), invitations: 12 }],
 *   x: 'day',
 *   y: 'invitations',
 *   label: 'Sent',
 *   form: 'bars',
 * };
 * ```
 */
export interface OverTimeProps<Row> extends
  ChartProps,
  Measure<Row>,
  Pick<
    RootProps<Row>,
    | 'data'
    | 'x'
    | 'view'
    | 'onView'
    | 'live'
    | 'link'
    | 'scale'
    | 'curve'
    | 'rest'
    | 'timeZone'
  > {
  /** The same measure one period earlier. */
  readonly before?: Measure<Row>;
  /** The value to reach. The forms `limit` and `level` read every value against it. */
  readonly goal?: { readonly value: number; readonly label: string };
  /** The same total in parts, for the form `stack`. */
  readonly parts?: readonly Measure<Row>[];
  /** A count under the chart, for the form `limit`. */
  readonly count?: Measure<Row>;
  /** Weeks, months or teams, for the form `weeks`. */
  readonly groups?: GroupsProps<Row>;
  /** The form of this chart. The theme chooses it otherwise. */
  readonly form?: FormOf<'time'>;
  /** More marks, drawn on top in every form. */
  readonly children?: ChartContent;
}

const Chart = createChart<LooseRow>();

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.time = [
  'area',
  'pair',
  'line',
  'bars',
  'slim',
  'diff',
  'stack',
  'brush',
  'weeks',
  'pills',
  'limit',
  'level',
];

/** A form can need more than the app has. The nearest form that fits applies then. */
function usableForm(wish: FormOf<'time'>, props: OverTimeProps<LooseRow>): FormOf<'time'> {
  if (wish === 'stack' && !props.parts?.length) return 'bars';
  if (wish === 'weeks' && !props.groups) return 'bars';
  if (wish === 'level' && !props.goal) return 'bars';
  if (wish === 'limit' && !props.goal) return 'area';
  return wish === 'diff' && !props.before ? 'area' : wish;
}

/** The marks of a form. */
function marksOf(
  form: FormOf<'time'>,
  props: OverTimeProps<LooseRow>,
  peak: 'peak' | undefined,
): ChartContent {
  const { y, label, before, goal, parts, groups, count } = props;
  const measure = { y, label };
  const past = (dash?: boolean) =>
    before && <Chart.Line key='past' {...before} tone='quiet' dash={dash} />;
  const over = (row: LooseRow) =>
    goal !== undefined && (readAmount(row, y) ?? -Infinity) > goal.value;
  switch (form) {
    case 'line':
      return [<Chart.Line key='line' {...measure} />, past(true)];
    case 'pair':
      return (
        <>
          <Chart.Area {...measure} tone={1} />
          {before && <Chart.Area {...before} tone='quiet' />}
        </>
      );
    case 'bars':
      return <Chart.Bar {...measure} before={before} focus={peak} />;
    case 'slim':
      return [past(), <Chart.Bar key='bar' {...measure} tone={1} shape='slim' />];
    case 'diff':
      return before && (
        <>
          <Between<LooseRow> y={y} than={before.y} />
          {past()}
          <Chart.Line {...measure} tone={1} />
        </>
      );
    case 'stack':
      return (
        <Chart.Stack>
          {parts?.map((part) => <Chart.Bar key={part.y} y={part.y} label={part.label} />)}
        </Chart.Stack>
      );
    case 'weeks':
      return (
        <>
          <Chart.Bar {...measure} before={before} focus='peak' />
          {groups && <Groups<LooseRow> {...groups} />}
        </>
      );
    case 'pills':
      return <Chart.Bar {...measure} shape='pill' track focus='peak' />;
    case 'limit':
      return (
        <>
          <Chart.Area {...measure} base={goal?.value} />
          {count && <Strip<LooseRow> {...count} focus={over} />}
        </>
      );
    case 'level':
      return <Chart.Bar {...measure} split={goal?.value} focus='peak' />;
    default:
      return [
        <Chart.Area key='area' {...measure} />,
        past(true),
        form === 'brush' && <Brush<LooseRow> key='brush' y={y} />,
      ];
  }
}

/** The chart without the type of its row. */
function LooseOverTime(props: OverTimeProps<LooseRow>): VNode {
  const { x, data, goal, children } = props;
  const form = usableForm(useForm('time', FORMS, props.form), props);
  const { settings } = useSharedSettings();
  const peak = settings?.highlight === 'peak' ? 'peak' : undefined;
  const later = useMemo(() => form === 'brush' ? laterHalf(data, x) : undefined, [form, data, x]);
  return (
    <Chart.Root
      {...props}
      view={props.view ?? later}
      form={form}
      rest={props.rest ?? 'peak'}
      zero={form !== 'limit'}
    >
      {marksOf(form, props, peak)}
      {goal && <Chart.Rule y={goal.value} label={goal.label} />}
      {children}
    </Chart.Root>
  );
}

/**
 * Show one measure over time. The theme chooses one of twelve forms, and the app keeps the same
 * code.
 *
 * In a page, this is a complete chart with axes and a table of the values. In an island, a reader
 * can also point at a value, pin it, compare two dates and hide a series.
 *
 * @example
 * ```tsx
 * import { OverTime } from '@netscript/charts/over-time';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 *   monthBefore: number;
 * }
 *
 * export const Invitations = (props: { days: Day[] }) => (
 *   <OverTime
 *     title='Invitations'
 *     description='Sent each day'
 *     data={props.days}
 *     x='day'
 *     y='invitations'
 *     label='Sent'
 *     before={{ y: 'monthBefore', label: 'Month before' }}
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the texts.
 * @returns A figure with the chart.
 */
export function OverTime<Row extends object>(props: OverTimeProps<Row>): ChartContent {
  // The type of the row only exists for TypeScript, which has checked the columns here.
  const loose: object = props;
  return <LooseOverTime {...loose as OverTimeProps<LooseRow>} />;
}
