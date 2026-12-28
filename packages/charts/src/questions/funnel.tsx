/**
 * `Funnel` shows how many people stay from one step to the next, in one of six forms.
 *
 * @example
 * ```tsx
 * import { Funnel } from '@netscript/charts/funnel';
 *
 * interface Step {
 *   step: string;
 *   people: number;
 * }
 *
 * export const SignUp = (props: { steps: Step[] }) => (
 *   <Funnel title='From invitation to member' data={props.steps} name='step' value='people' />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { CHART_QUESTIONS, FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import type { RowAmount, RowName as NameOfRow } from '../domain/rows.ts';
import { ChartFigure, RowName } from '../figure/chart-figure.tsx';
import { negativeText, unreadableText } from '../model/figure-problems.ts';
import { readFigureRows } from '../model/figure-rows.ts';
import { round } from '../model/path.ts';
import { useForm } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/funnel.sheet.ts';

/**
 * The properties of {@link Funnel}.
 *
 * @example
 * ```ts
 * import type { FunnelProps } from '@netscript/charts/funnel';
 *
 * interface Step {
 *   step: string;
 *   people: number;
 * }
 * const chart: FunnelProps<Step> = {
 *   title: 'From invitation to member',
 *   data: [{ step: 'Invited', people: 480 }, { step: 'Opened', people: 310 }],
 *   name: 'step',
 *   value: 'people',
 *   form: 'flow',
 * };
 * ```
 */
export interface FunnelProps<Row> extends ChartProps {
  /** The steps in order. */
  readonly data: readonly Row[];
  /** The name of a step: a column with text, or a function. */
  readonly name: NameOfRow<Row>;
  /** How many reach a step: a column with numbers, or a function. */
  readonly value: RowAmount<Row>;
  /** Where the name of a step leads. */
  readonly href?: (row: Row) => string | undefined;
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'funnel'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'funnel'>;
}

/** The compiler compares the list with the one of the package. */
const FORMS: typeof CHART_QUESTIONS.funnel = ['steps', 'flow', 'bars', 'center', 'lost', 'rings'];

/** The band from one step to the next, in a box of 1000 by 1000 that the browser stretches. */
function band(now: number, next: number): string {
  const [top, low] = [now, next].map((part) => round(500 - 500 * part, 1));
  const [bottom, high] = [round(1000 - top, 1), round(1000 - low, 1)];
  return `M0 ${top}H420C720 ${top} 700 ${low} 1000 ${low}V${high}` +
    `C700 ${high} 720 ${bottom} 420 ${bottom}H0Z`;
}

/** The width of a digit as a part of its height. */
const DIGIT = 0.62;
/** The longest number of a step that stands beside other steps. */
const LONGEST = 8;

/**
 * Show the steps of a process. Each step has its value, and the part that stayed from the step
 * before.
 *
 * @example
 * ```tsx
 * import { Funnel } from '@netscript/charts/funnel';
 *
 * interface Step {
 *   step: string;
 *   people: number;
 *   path: string;
 * }
 *
 * export const SignUp = (props: { steps: Step[] }) => (
 *   <Funnel
 *     title='From invitation to member'
 *     data={props.steps}
 *     name='step'
 *     value='people'
 *     href={(row) => row.path}
 *     form='lost'
 *   />
 * );
 * ```
 *
 * @param props The rows, the columns and the form.
 * @returns A figure with the chart.
 */
export function Funnel<Row>(props: FunnelProps<Row>): ChartContent {
  const { title, data, href } = props;
  const form = useForm('funnel', FORMS, props.form, props.suggest);
  const texts = useTexts(props);
  const { names, keys, raw, values } = readFigureRows(data, props.name, props.value);
  useProblems(
    title,
    () => [unreadableText('value', raw, values), negativeText('value', values)],
    [data],
  );
  const areas = values.map((value) => Math.max(value ?? 0, 0));
  // A later step can have more than the first one, for example when people come back.
  const most = Math.max(...areas) || 1;
  const numbers = raw.map(texts.full);
  // Beside each other, the steps have no room for long numbers. A screen reader gets all digits.
  const short = (form === 'steps' || form === 'flow') &&
    numbers.some((text) => text.length > LONGEST);
  const shown = short
    ? values.map((value, i) => value === null ? numbers[i] : texts.short(value))
    : numbers;
  const mark = form === 'rings'
    ? { 'data-shape': 'tint' }
    : { 'data-fill': form === 'steps' ? 'up' : form === 'center' ? 'block' : 'end' };
  return (
    <ChartFigure
      {...props}
      chart='funnel'
      form={form}
      empty={values.every((value) => value === null)}
      content={[names, raw]}
      style={variables({
        '--count': data.length,
        '--digits': Math.max(4, ...shown.map((text) => text.length)) * DIGIT,
      })}
    >
      {(blank) => (
        <ol data-part='steps'>
          {data.map((row, i) => {
            const now = values[i];
            const before = i ? values[i - 1] : null;
            // A gap and a step without people have no part that could stay.
            const stayed = now !== null && now >= 0 && before !== null && before > 0
              ? now / before
              : null;
            const part = areas[i] / most;
            const earlier = i ? areas[i - 1] / most : part;
            return (
              <li
                key={keys[i]}
                data-i={i}
                data-tone='1'
                style={variables({
                  '--q': part,
                  '--p': i ? Math.min(stayed ?? 0, 1) : Math.sign(part),
                  '--prev': earlier,
                  '--i': i,
                })}
              >
                <RowName href={href?.(row)} blank={blank}>{names[i]}</RowName>
                <b>
                  {short ? <span aria-hidden='true'>{shown[i]}</span> : shown[i]}
                  {short && <span class='ns-plot-words'>{numbers[i]}</span>}
                </b>
                {i > 0 && <em>{texts.percent(stayed, form === 'lost' ? 1 : 0)}</em>}
                {form === 'lost' && i > 0 && (
                  <small>
                    {stayed === null ? '' : texts.signed(Number(now) - Number(before))}
                  </small>
                )}
                <div data-part='cell' aria-hidden='true'>
                  {i > 0 && now !== null && earlier > part && <i data-part='gone' />}
                  {form === 'flow'
                    ? (
                      <svg viewBox='0 0 1000 1000' preserveAspectRatio='none'>
                        <path d={band(part, (areas[i + 1] ?? areas[i]) / most)} />
                      </svg>
                    )
                    : part > 0 && (form !== 'lost' || !i || stayed !== null) && (
                      <i
                        data-part='stay'
                        {...mark}
                        data-dim={i > 0 && form !== 'steps' &&
                            (i < data.length - 1 || form === 'center') ||
                          undefined}
                      />
                    )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </ChartFigure>
  );
}
