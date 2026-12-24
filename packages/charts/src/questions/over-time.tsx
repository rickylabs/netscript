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
import { useMemo } from 'preact/hooks';
import { createChart } from '../axis/create-chart.ts';
import { Between } from '../axis/marks/between.tsx';
import { Brush } from '../axis/marks/brush.tsx';
import { Groups } from '../axis/marks/groups.tsx';
import { Strip } from '../axis/marks/strip.tsx';
import type { ChartContent } from '../domain/content.ts';
import type { AreaProps, BarProps, GroupsProps, Tone } from '../domain/marks.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps, RootProps } from '../domain/root.ts';
import { type LooseRow, type NumberColumn, readAmount } from '../domain/rows.ts';
import { laterHalf } from '../model/rows.ts';
import { useFormWithData, useSharedSettings } from '../runtime/settings.ts';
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
    | 'name'
    | 'timeZone'
  > {
  /** The same measure one period earlier. */
  readonly before?: Measure<Row>;
  /**
   * What goes the other way, such as the members who left. Its values are zero or below, and it is
   * drawn like the first measure. The forms for one measure alone become `bars` or `area`.
   */
  readonly against?: Measure<Row> & { readonly tone?: Tone };
  /** The value to reach. The forms `limit` and `level` read every value against it. */
  readonly goal?: { readonly value: number; readonly label: string };
  /** The same total in parts, for the form `stack`. */
  readonly parts?: readonly Measure<Row>[];
  /** A count under the chart, for the form `limit`. */
  readonly count?: Measure<Row>;
  /** Weeks, months or teams, for the form `weeks`. */
  readonly groups?: GroupsProps<Row>;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'time'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'time'>;
  /** More marks, drawn on top in every form. */
  readonly children?: ChartContent;
}

const Chart = createChart<LooseRow>();
/** Only the first measure has a strong bar. */
const nothing = () => false;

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
  const raw: object = props;
  const loose = raw as OverTimeProps<LooseRow>;
  const { x, y, label, data, before, against, goal, parts, groups, count, children } = loose;
  const { settings } = useSharedSettings();
  const { Area, Bar, Line, Stack } = Chart;
  const area = (more?: Partial<AreaProps<LooseRow>>) => <Area y={y} label={label} {...more} />;
  const bars = (more: Partial<BarProps<LooseRow>>) => (
    <>
      <Bar y={y} label={label} {...more} />
      {against && <Bar {...against} shape={more.shape} focus={more.focus && nothing} />}
    </>
  );
  const past = (dash?: boolean) => before && <Line {...before} tone='quiet' dash={dash} />;
  const peak = 'peak' as const;
  /** The compiler compares the keys with `CHART_QUESTIONS.time`. */
  const marks: Record<typeof CHART_QUESTIONS.time[number], () => ChartContent> = {
    area: () => (
      <>
        {area()}
        {against && <Area {...against} />}
        {past(true)}
      </>
    ),
    pair: () => (
      <>
        {area({ tone: 1 })}
        {before && <Area {...before} tone='quiet' />}
      </>
    ),
    line: () => (
      <>
        <Line y={y} label={label} />
        {against && <Line {...against} />}
        {past(true)}
      </>
    ),
    bars: () => bars({ before, focus: settings?.highlight === peak ? peak : undefined }),
    slim: () => (
      <>
        {past()}
        {bars({ tone: 1, shape: 'slim' })}
      </>
    ),
    diff: () =>
      before && (
        <>
          <Between<LooseRow> y={y} than={before.y} />
          {past()}
          <Line y={y} label={label} tone={1} />
        </>
      ),
    stack: () => <Stack>{parts?.map(({ y, label }) => <Bar key={y} y={y} label={label} />)}</Stack>,
    brush: () => (
      <>
        {marks.area()}
        <Brush<LooseRow> y={y} />
      </>
    ),
    weeks: () => (
      <>
        {bars({ before, focus: peak })}
        {groups && <Groups<LooseRow> {...groups} />}
      </>
    ),
    pills: () => bars({ shape: 'pill', track: !against, focus: against ? undefined : peak }),
    limit: () =>
      goal && (
        <>
          {area({ base: goal.value })}
          {count && (
            <Strip<LooseRow>
              {...count}
              focus={(row) => (readAmount(row, y) ?? -Infinity) > goal.value}
            />
          )}
        </>
      ),
    level: () => bars({ split: goal?.value, focus: peak }),
  };
  /** What a form cannot do without. None of these forms has a place for `against`. */
  const needs: Partial<Record<FormOf<'time'>, unknown>> = {
    pair: true,
    diff: before,
    limit: goal,
    level: goal,
    stack: parts?.length,
    weeks: groups,
  };
  const lacks = (form: FormOf<'time'>) => form in needs && (!needs[form] || Boolean(against));
  const wish = useFormWithData(
    'time',
    Object.keys(marks) as FormOf<'time'>[],
    lacks,
    loose.form,
    loose.suggest,
  );
  const form = !lacks(wish) ? wish : ['level', 'stack', 'weeks'].includes(wish) ? 'bars' : 'area';
  const later = useMemo(() => form === 'brush' ? laterHalf(data, x) : undefined, [form, data, x]);
  return (
    <Chart.Root
      {...loose}
      view={loose.view ?? later}
      form={form}
      rest={loose.rest ?? peak}
      zero={form !== 'limit'}
    >
      {marks[form]()}
      {goal && <Chart.Rule y={goal.value} label={goal.label} />}
      {children}
    </Chart.Root>
  );
}
