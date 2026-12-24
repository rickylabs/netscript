/**
 * `Goal` shows how close a value is to its goal, in one of eight forms.
 *
 * @example
 * ```tsx
 * import { Goal } from '@netscript/charts/goal';
 *
 * export const Seats = (props: { used: number }) => (
 *   <Goal title='Seats in use' value={props.used} goal={250} />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import { fill, GOAL_ENGLISH } from '../domain/messages.ts';
import type { FormOf } from '../domain/questions.ts';
import type { ChartProps } from '../domain/root.ts';
import { type Amount, readNumber } from '../domain/rows.ts';
import { ChartFigure, Keys } from '../figure/chart-figure.tsx';
import { DASH } from '../model/axes/number-texts.ts';
import { unreadableText } from '../model/figure-problems.ts';
import { within } from '../model/figure-rows.ts';
import { linePath } from '../model/path.ts';
import { useCurve, useFormWithData, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/goal.sheet.ts';

/**
 * The properties of {@link Goal}.
 *
 * @example
 * ```ts
 * import type { GoalProps } from '@netscript/charts/goal';
 *
 * const chart: GoalProps = {
 *   title: 'Invitations this week',
 *   value: 86,
 *   goal: 120,
 *   pace: [14, 31, 55, 86, null, null, null],
 *   form: 'pace',
 * };
 * ```
 */
export interface GoalProps extends ChartProps {
  /** The value that is reached. `null` when nobody has measured it. */
  readonly value: Amount | null;
  /** The value to reach, above zero. */
  readonly goal: Amount;
  /**
   * The end of the scale in the forms `ruler` and `dial`. By default it is 20 percent above the
   * goal, or at a value that is higher.
   */
  readonly max?: number;
  /**
   * The total after each step on the way, for the form `pace`. The list has one entry for each step
   * until the goal is due, with `null` for the ones that are ahead.
   */
  readonly pace?: readonly (Amount | null)[];
  /** The form that suits the data. The theme can choose another one. */
  readonly suggest?: FormOf<'goal'>;
  /** The form of this chart, whatever the theme chooses. */
  readonly form?: FormOf<'goal'>;
}

/** `pace` needs its own data, so the chart draws the first form without it. */
const FORMS: readonly FormOf<'goal'>[] = [
  'arc',
  'ring',
  'bar',
  'ruler',
  'waffle',
  'dial',
  'figure',
  'pace',
];
/** The cells of the form `waffle`. */
const CELLS = 100;
/** The numbers on the scale of `ruler` and `dial`, as parts of the goal. */
const MARKS = [0, 0.25, 0.5, 0.75, 1];

/**
 * Show a value against its goal. The part that is reached stands in the chart as text.
 *
 * @example
 * ```tsx
 * import { Goal } from '@netscript/charts/goal';
 *
 * export const Answered = (props: { answered: number; sent: number }) => (
 *   <Goal
 *     title='Invitations answered'
 *     value={props.answered}
 *     goal={props.sent}
 *     form='ruler'
 *   />
 * );
 * ```
 *
 * @param props The value, the goal and the form.
 * @returns A figure with the chart.
 */
export function Goal(props: GoalProps): ChartContent {
  const { title, pace } = props;
  const lacks = (form: FormOf<'goal'>) => form === 'pace' && !pace;
  const wish = useFormWithData('goal', FORMS, lacks, props.form, props.suggest);
  const form = lacks(wish) ? 'arc' : wish;
  const curve = useCurve();
  const texts = useTexts(props);
  const messages = useMessages(GOAL_ENGLISH, props.messages);
  const value = readNumber(props.value);
  const goal = readNumber(props.goal) ?? 0;
  const steps = pace?.map(readNumber) ?? [];
  useProblems(
    title,
    () => [
      unreadableText('value', [props.value], [value]),
      unreadableText('pace', pace ?? [], steps),
      goal <= 0 &&
      `The goal is ${props.goal}. Only a goal above zero has a part that is reached, ` +
        'so the chart shows a dash. Give the chart a goal above zero.',
    ],
    [props.value, props.goal, pace],
  );
  const part = value === null || goal <= 0 ? null : value / goal;
  const percent = texts.percent(part);
  const of = fill(messages.ofGoal, { goal: texts.full(props.goal) });
  const round = form === 'arc' || form === 'ring';
  const scaled = form === 'ruler' || form === 'dial';
  const max = Math.max(goal, props.max ?? Math.max(goal * 1.2, value ?? 0));
  const scale = scaled && max > 0 ? goal / max : 1;
  const reached = within((part ?? 0) * scale);
  const state = props.status ?? 'ready';
  const hidden = value === null || state !== 'ready' && state !== 'partial';
  // Suppress intermediate scale labels when a high maximum compresses the goal segment.
  const shown = scale < 0.15 ? [1] : scale < 0.3 ? [0, 1] : scale < 0.6 ? [0, 0.5, 1] : MARKS;
  const marks = texts.labels(shown.map((mark) => mark * goal));

  const drawing = () => {
    if (form === 'pace') {
      const high = Math.max(goal, ...steps.map((step) => step ?? 0)) || 1;
      // The way starts at zero, before the first step.
      const all = [0, ...steps].map((step) => step === null ? null : step / high);
      const along = all.map((_, i) => i / (all.length - 1 || 1));
      const last = all.findLastIndex((step) => step !== null);
      return (
        <div data-part='pace' data-tone='1'>
          <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none' aria-hidden='true'>
            <path data-part='under' d={linePath(along, all, { curve, base: 0 })} />
            <path
              data-part='even'
              d={linePath([0, 1], [0, goal / high], { curve: 'straight' })}
              vector-effect='non-scaling-stroke'
            />
            <path d={linePath(along, all, { curve })} vector-effect='non-scaling-stroke' />
          </svg>
          <i data-part='dot' style={variables({ '--x': along[last], '--y': all[last] ?? 0 })} />
        </div>
      );
    }
    const arc = round ? 'arc' : undefined;
    // A value above zero has at least one cell.
    const cells = form === 'waffle' ? Math.round(reached * CELLS) || 1 : undefined;
    const line = arc || cells || form === 'dial' ? undefined : 'end';
    return (
      <>
        <i
          data-part='track'
          data-shape={arc}
          data-fill={line}
          style={variables({ '--from': 0, '--q': 1 })}
        />
        <i
          data-part='reach'
          data-shape={arc ?? (cells && 'cells')}
          data-fill={line}
          hidden={!reached}
          style={variables({ '--from': 0, '--q': reached, '--to': cells })}
        />
        {form === 'dial' && <i data-part='needle' />}
        {scaled && <i data-part='target' />}
        {form === 'ruler' && (
          <b data-part='target-label' style={variables({ '--at': scale })}>{messages.goal}</b>
        )}
        {scaled && (
          <div data-part='scale'>
            {marks.map((text, i) => (
              <span key={i} style={variables({ '--at': shown[i] * scale })}>
                {text}
              </span>
            ))}
          </div>
        )}
        {round && (
          <p data-part='centre' style={variables({ '--letters': percent.length })}>
            <strong>{hidden ? DASH : percent}</strong>
            <bdi>{of}</bdi>
          </p>
        )}
      </>
    );
  };
  const spoken = fill(messages.reached, {
    percent,
    value: texts.full(props.value),
    goal: texts.full(props.goal),
  });
  return (
    <ChartFigure
      {...props}
      chart='goal'
      form={form}
      empty={value === null}
      content={[props.value, props.goal, pace]}
      figure={props.figure ?? (round ? undefined : percent)}
      note={props.note ??
        (round
          ? undefined
          : form === 'figure' && !hidden
          ? `${texts.full(props.value)} ${of}`
          : of)}
    >
      {(blank, id) => (
        <>
          {form === 'pace' && (
            <Keys
              items={[{ label: messages.soFar, kind: 'line' }, {
                label: messages.evenPace,
                kind: 'dash',
                tone: 'quiet',
              }]}
            />
          )}
          <div
            data-part='meter'
            data-tone='1'
            role='meter'
            aria-labelledby={`${id}t`}
            aria-valuemin={Math.min(0, value ?? 0)}
            aria-valuemax={Math.max(goal, value ?? 0)}
            aria-valuenow={value ?? 0}
            aria-valuetext={blank ? DASH : spoken}
            style={variables({
              '--q': reached,
              '--goal': scale,
              '--signs': form === 'dial'
                ? Math.max(...marks.map((text) => text.length))
                : undefined,
            })}
          >
            {drawing()}
          </div>
          {form === 'pace' && (
            <p class='ns-plot-words'>
              {`${messages.soFar}: ${steps.map((step) => texts.full(step)).join(', ')}`}
            </p>
          )}
        </>
      )}
    </ChartFigure>
  );
}
