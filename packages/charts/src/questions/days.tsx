/**
 * `Days` shows one value for each day, as a calendar or as a strip.
 *
 * @example
 * ```tsx
 * import { Days } from '@netscript/charts/days';
 *
 * interface Day {
 *   day: Date;
 *   signIns: number;
 * }
 *
 * export const SignIns = (props: { days: Day[] }) => (
 *   <Days
 *     title='Sign-ins by day'
 *     data={props.days}
 *     day='day'
 *     value='signIns'
 *     timeZone='Europe/Zurich'
 *   />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowDay } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure } from '../figure/chart-figure.tsx';
import { dateFormat } from '../model/axes/formats.ts';
import { DASH } from '../model/axes/number-texts.ts';
import { calendarOf, firstWeekday, MOST_DAYS } from '../model/days.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { between, longestOf, rangeOf, readBy, readValues } from '../model/figure-rows.ts';
import { tintOf } from '../model/matrix.ts';
import { safeHref } from '../runtime/href.ts';
import { useForm, useSharedSettings } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/days.sheet.ts';

/**
 * The properties of {@link Days}.
 *
 * @example
 * ```ts
 * import type { DaysProps } from '@netscript/charts/days';
 *
 * interface Day {
 *   day: Date;
 *   signIns: number;
 *   path: string;
 * }
 * const chart: DaysProps<Day> = {
 *   title: 'Sign-ins by day',
 *   data: [{ day: new Date('2026-05-04'), signIns: 412, path: '/reports/2026-05-04' }],
 *   day: 'day',
 *   value: 'signIns',
 *   focus: (row) => row.signIns > 400,
 *   href: (row) => row.path,
 *   form: 'strip',
 * };
 * ```
 */
export interface DaysProps<Row> extends ChartProps {
  /** One row for each day, in any order. A day without a row shows as a missing value. */
  readonly data: readonly Row[];
  /** The day of a row: a column with dates, or a function. */
  readonly day: RowDay<Row>;
  /** The value of a day: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** The days that stand out. The one with the highest value by default. */
  readonly focus?: (row: Row) => boolean;
  /** Where a day leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The time zone in which a day starts. `UTC` by default. */
  readonly timeZone?: string;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'days'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'days'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.days = ['month', 'strip'];
/** A strip with more days than this can be wider than a phone. */
const WEEK = 7;
/** The longest number in a day. */
const LONGEST = 5;

/**
 * Show one value for each day. The week starts on the day that is usual in the region of `locale`.
 *
 * @example
 * ```tsx
 * import { Days } from '@netscript/charts/days';
 *
 * interface Day {
 *   date: string;
 *   signIns: number | null;
 * }
 *
 * export const LastWeek = (props: { days: Day[] }) => (
 *   <Days
 *     title='Sign-ins in the last seven days'
 *     data={props.days}
 *     day={(row) => new Date(row.date)}
 *     value='signIns'
 *     form='strip'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Days<Row>(props: DaysProps<Row>): ChartContent {
  const { title, data, focus, href } = props;
  const form = useForm('days', FORMS, props.form, props.suggest);
  const shared = useSharedSettings();
  const timeZone = props.timeZone ?? shared.timeZone ?? 'UTC';
  const texts = useTexts(props);
  const amounts = amountsOf(texts, LONGEST);
  const { raw, values } = readValues(data, props.value);
  const { days, invalid, replaced, earlier } = calendarOf(
    data.map((row) => readBy(row, props.day)),
    timeZone,
  );
  useProblems(
    title,
    () => [
      unreadableText('value', raw, values),
      negativeText('value', values),
      invalid > 0 && `Rows whose day is not a valid Date: ${invalid}. The chart leaves them out.`,
      replaced > 0 &&
      `Rows with the same day in ${timeZone}: ${replaced}. Only the last one of each day shows. ` +
        'Add them up before you pass them.',
      earlier > 0 &&
      `Days before the ones that show: ${earlier}. The chart ends at the last day and shows up to ` +
        `${MOST_DAYS}. Pass a shorter period.`,
    ],
    [data, timeZone],
  );
  const known = days.map(({ row }) => row === undefined ? null : values[row]);
  const [, most] = rangeOf(known);
  const highest = known.indexOf(most);
  const weekday = firstWeekday(texts.locale);
  const format = (options: Intl.DateTimeFormatOptions) =>
    dateFormat(texts.locale, { timeZone: 'UTC', ...options });
  // Browsers do not agree on the comma between a weekday and its date, so each has its own format.
  const [number, month, name, long, full, eraFull] = [
    format({ day: 'numeric' }),
    format({ month: 'short' }),
    format({ weekday: 'short' }),
    format({ weekday: 'long' }),
    format({ day: 'numeric', month: 'long', year: 'numeric' }),
    format({ day: 'numeric', month: 'long', year: 'numeric', era: 'short' }),
  ];
  return (
    <ChartFigure
      {...props}
      chart='days'
      form={form}
      empty={known.every((value) => value === null)}
      content={[days, raw]}
      style={variables({
        '--digits': longestOf(
          known.map((_, i) => amounts.text(days[i].row === undefined ? null : raw[days[i].row])),
        ),
      })}
    >
      {(blank, id) => (
        <>
          {form === 'month' && (
            <div data-part='week' aria-hidden='true'>
              {Array.from({ length: 7 }, (_, i) => (
                // The first day of 2023 was a Sunday.
                <span key={i}>{name.format(Date.UTC(2023, 0, 1 + weekday + i))}</span>
              ))}
            </div>
          )}
          <ol
            data-part='days'
            tabIndex={form === 'strip' && days.length > WEEK && !blank ? 0 : undefined}
            aria-labelledby={`${id}t`}
          >
            {days.map(({ day, row }, i) => {
              const value = known[i];
              const item = row === undefined ? undefined : data[row];
              const address = blank || item === undefined ? undefined : safeHref(href?.(item));
              const marked = focus
                ? item !== undefined && focus(item)
                : value !== null && most > 0 && i === highest;
              const part = value === null || value <= 0 || most <= 0 ? 0 : between(value, 0, most);
              const Name = address === undefined ? 'span' : 'a';
              const date = new Date(day);
              const starts = !i || date.getUTCDate() === 1;
              return (
                <li
                  key={day}
                  data-tone='1'
                  data-none={value === null || undefined}
                  data-tint={form === 'month' && value !== null && value >= 0 && most > 0
                    ? tintOf(value, 0, most)
                    : undefined}
                  data-peak={marked || undefined}
                  style={variables({
                    '--q': form === 'strip' ? part : undefined,
                    '--day': i || form === 'strip'
                      ? undefined
                      : (date.getUTCDay() - weekday + 7) % 7 + 1,
                  })}
                >
                  {form === 'strip' && (
                    <>
                      <i data-fill={part > 0 ? 'up' : undefined} />
                      <small aria-hidden='true'>{name.format(day)}</small>
                    </>
                  )}
                  <Name data-part='name' href={address}>
                    <time dateTime={date.toISOString().split('T')[0]}>
                      <span aria-hidden='true'>
                        {number.format(day)}
                        {starts && <small>{` ${month.format(day)}`}</small>}
                      </span>
                      <span class='ns-plot-words'>
                        {`${long.format(day)}, ${
                          (date.getUTCFullYear() <= 0 ? eraFull : full).format(day)
                        }`}
                      </span>
                    </time>
                  </Name>
                  <b>{item === undefined ? DASH : amounts.show(raw[row!])}</b>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </ChartFigure>
  );
}
