/**
 * `Spans` shows how long each thing runs, until when, and how large it is.
 *
 * @example
 * ```tsx
 * import { Spans } from '@netscript/charts/spans';
 *
 * interface Loan {
 *   title: string;
 *   lent: Date;
 *   due: Date;
 *   pages: number;
 * }
 *
 * export const Loans = (props: { loans: Loan[]; today: Date }) => (
 *   <Spans
 *     title='Books on loan'
 *     data={props.loans}
 *     name='title'
 *     start='lent'
 *     end='due'
 *     value='pages'
 *     now={props.today}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { fill, SPANS_ENGLISH } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowDay, RowName as NameOfRow } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure, RowName } from '../figure/chart-figure.tsx';
import { Along } from '../figure/labels.tsx';
import { dateFormat } from '../model/axes/formats.ts';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { longestOf, rangeOf, readBy, readFigureRows } from '../model/figure-rows.ts';
import { roomOf } from '../model/label-places.ts';
import { spanPlaces } from '../model/spans.ts';
import { useCurve, useMessages, useSharedSettings } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/spans.sheet.ts';

/**
 * The properties of {@link Spans}.
 *
 * @example
 * ```ts
 * import type { SpansProps } from '@netscript/charts/spans';
 *
 * interface Loan {
 *   title: string;
 *   lent: Date;
 *   due: Date;
 *   pages: number;
 * }
 * const chart: SpansProps<Loan> = {
 *   title: 'Books on loan',
 *   data: [{
 *     title: 'Moby-Dick',
 *     lent: new Date('2026-05-04'),
 *     due: new Date('2026-06-01'),
 *     pages: 635,
 *   }],
 *   name: 'title',
 *   start: 'lent',
 *   end: 'due',
 *   value: 'pages',
 *   now: new Date('2026-05-20'),
 *   detail: (row) => row.due.toLocaleDateString('en'),
 * };
 * ```
 */
export interface SpansProps<Row> extends ChartProps {
  /** The rows in the order in which they stand. Two rows can have the same name. */
  readonly data: readonly Row[];
  /** The name of a row: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** The first day of a row: a column with dates, or a function. */
  readonly start: RowDay<Row>;
  /** The last day of a row: a column with dates, or a function. */
  readonly end: RowDay<Row>;
  /** How large a row is: a column with numbers, or a function. The area of its mark shows it. */
  readonly value: RowAmount<Row>;
  /**
   * The present moment. A line marks its day, and a row that ended before it is late. Leave it out
   * for things that are done.
   */
  readonly now?: Date;
  /** The scale starts here at the earliest. An earlier start stands at the edge. */
  readonly from?: Date;
  /** A few words below the value: a column with text, or a function. */
  readonly detail?: NameOfRow<Row>;
  /** The color of a row. A late one has the color of an error by default, the others the first. */
  readonly tone?: (row: Row) => Tone | undefined;
  /** Where the name of a row leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The time zone in which a day starts. `UTC` by default. */
  readonly timeZone?: string;
}

/** The narrowest scale in pixels. It is in a chart that has just enough room for the names beside it. */
const NARROW = 190;
/** A letter is narrower than a digit, except in a font with one width. */
const LETTER = 0.92;
/** The longest number beside a row. */
const LONGEST = 11;
/** From this many days on, a label names the year. */
const YEAR = 300;

/**
 * Show how long each thing runs. A drop grows from the first day of a row to its last one, and the
 * area of its round end is the value. A hatched stretch leads from the end of a late row to today.
 *
 * @example
 * ```tsx
 * import { Spans } from '@netscript/charts/spans';
 *
 * interface Order {
 *   customer: string;
 *   ordered: Date;
 *   promised: Date;
 *   total: number;
 *   path: string;
 * }
 *
 * export const OpenOrders = (props: { orders: Order[]; today: Date }) => (
 *   <Spans
 *     title='Open orders'
 *     data={props.orders}
 *     name='customer'
 *     start='ordered'
 *     end='promised'
 *     value='total'
 *     now={props.today}
 *     detail={(row) => row.promised < props.today ? 'late' : 'on time'}
 *     href={(row) => row.path}
 *     format={{ style: 'currency', currency: 'CHF' }}
 *   />
 * );
 * ```
 *
 * @param props The rows, their days and their values.
 * @returns A figure with the chart.
 */
export function Spans<Row>(props: SpansProps<Row>): ChartContent {
  const { title, data, tone, href, detail } = props;
  const shared = useSharedSettings();
  const timeZone = props.timeZone ?? shared.timeZone ?? 'UTC';
  const texts = useTexts(props);
  const amounts = amountsOf(texts, LONGEST);
  const messages = useMessages(SPANS_ENGLISH, props.messages);
  const smooth = useCurve() === 'smooth';
  const { names, keys, raw, values } = readFigureRows(data, props.name, props.value);
  const details = data.map((row) => detail ? String(readBy(row, detail) ?? '') : '');
  const write = (options: Intl.DateTimeFormatOptions) =>
    dateFormat(texts.locale, { timeZone: 'UTC', day: 'numeric', ...options });
  const [short, withYear, full] = [
    write({ month: 'short' }),
    write({ month: 'short', year: '2-digit' }),
    write({ month: 'long', year: 'numeric' }),
  ];
  const labelOf = (days: number) => days > YEAR ? withYear : short;
  const { spans, ticks, today, days, invalid, reversed } = spanPlaces(
    data.map((row) => readBy(row, props.start)),
    data.map((row) => readBy(row, props.end)),
    {
      now: props.now,
      from: props.from,
      timeZone,
      // The widest month of a language is not known, so September stands for it.
      room: (days) => roomOf([messages.today, labelOf(days).format(Date.UTC(2020, 8, 28))], NARROW),
    },
  );
  useProblems(
    title,
    () => [
      unreadableText('value', raw, values),
      negativeText('value', values),
      invalid > 0 &&
      `Rows whose start or end is not a valid Date: ${invalid}. They have a text and no mark.`,
      reversed > 0 && `Rows that end before they start: ${reversed}. They have a text and no mark.`,
    ],
    [data, timeZone],
  );
  const label = labelOf(days);
  const drawn = spans.map((span, i) => (values[i] ?? -1) < 0 ? undefined : span);
  // A row without a mark does not make the other marks smaller.
  const [, most] = rangeOf(values.map((value, i) => drawn[i] ? value : null));
  return (
    <ChartFigure
      {...props}
      chart='spans'
      empty={drawn.every((span) => !span)}
      content={[spans, raw]}
      style={variables({
        '--digits': Math.max(
          longestOf(raw.map(amounts.text)),
          Math.ceil(longestOf(details) * LETTER),
        ),
        '--now': today?.at,
      })}
    >
      {(blank) => (
        <div data-part='scale'>
          <ol data-part='rows'>
            {data.map((row, i) => {
              const [span, mark, late] = [spans[i], drawn[i], spans[i]?.late];
              return (
                <li
                  key={keys[i]}
                  data-i={i}
                  data-tone={tone?.(row) ?? (late ? undefined : 1)}
                  data-late={late || undefined}
                >
                  <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
                  <div
                    data-part='lane'
                    aria-hidden='true'
                    style={variables({
                      '--from': mark?.from,
                      '--to': mark?.to,
                      '--size': mark && most > 0 ? Math.sqrt(values[i]! / most) : 0,
                    })}
                  >
                    {mark && (
                      <>
                        {late && today && <i data-part='wait' />}
                        <svg viewBox='0 0 100 100' preserveAspectRatio='none'>
                          <path
                            d={smooth
                              ? 'M0 50C50 50 60 0 100 0V100C60 100 50 50 0 50Z'
                              : 'M0 50L100 0V100Z'}
                          />
                        </svg>
                        <i data-part='body' />
                      </>
                    )}
                    {today && <i data-part='now' />}
                  </div>
                  <b>
                    <span>{amounts.show(raw[i])}</span>
                    {details[i] && (
                      <small>
                        <bdi>{details[i]}</bdi>
                      </small>
                    )}
                  </b>
                  {span && (
                    <span class='ns-plot-words'>
                      {` ${
                        fill(messages.span, {
                          from: full.format(span.start),
                          to: full.format(span.end),
                        })
                      }${late ? `, ${messages.late}` : ''}`}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <Along
            labels={ticks.map(({ day, at }) => ({
              text: day === today?.day ? messages.today : label.format(day),
              at,
              minor: false,
              strong: day === today?.day,
            }))}
          />
        </div>
      )}
    </ChartFigure>
  );
}
