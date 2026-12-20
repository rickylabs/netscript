/**
 * `Trend` draws a few values beside a number, as a line, as bars or as a part of a scale.
 *
 * @example
 * ```tsx
 * import { Trend } from '@netscript/charts/trend';
 *
 * export const Members = (props: { weeks: number[] }) => (
 *   <p>
 *     Members <strong>{props.weeks.at(-1)}</strong> <Trend values={props.weeks} />
 *   </p>
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import type { ChartSetting, FormOf } from '../domain/questions.ts';
import { type Amount, readNumber } from '../domain/rows.ts';
import { Line } from '../figure/line.tsx';
import { unreadableText } from '../model/figure-problems.ts';
import { within } from '../model/figure-rows.ts';
import { useCurve, useForm } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import '../styles/base.sheet.ts';
import '../styles/trend.sheet.ts';

/**
 * The properties of {@link Trend}.
 *
 * @example
 * ```ts
 * import type { TrendProps } from '@netscript/charts/trend';
 *
 * const members: TrendProps = {
 *   values: [12, 14, null, 18, 21],
 *   suggest: 'bars',
 *   label: 'Members in the last five weeks, from 12 to 21',
 * };
 * ```
 */
export interface TrendProps {
  /** The values in order, with `null` for a gap. */
  readonly values: readonly (Amount | null)[];
  /** The same measure one period earlier, drawn as a quiet line in `line` and `area`. */
  readonly before?: readonly (Amount | null)[];
  /** The form that suits this number. The theme can choose another one. */
  readonly suggest?: FormOf<'trend'>;
  /**
   * The part from 0 to 1 that `ruler` and `meter` fill. Without it, they show the last value on a
   * scale from zero to the highest one.
   */
  readonly part?: number;
  /** An earlier part from 0 to 1, as a line across the form `ruler`. */
  readonly was?: number;
  /**
   * A sentence for screen readers. Without it they skip the drawing, because the number stands
   * beside it as text.
   */
  readonly label?: string;
  /** The color of the theme. The first one by default. */
  readonly tone?: Tone;
  /** How the line connects its points. The setting of the theme applies without it. */
  readonly curve?: ChartSetting<'curve'>;
  /** The form of this drawing. `fit` leaves the choice to the theme, then to `suggest`. */
  readonly form?: FormOf<'trend'>;
}

type DrawnForm = Exclude<FormOf<'trend'>, 'fit'>;
/** The compiler compares the list with the one of the package. `fit` is the search itself. */
const FORMS: readonly DrawnForm[] = ['line', 'bars', 'area', 'ruler', 'meter', 'none'];

/**
 * Draw a few values beside a number. The drawing is as wide as its container.
 *
 * @example
 * ```tsx
 * import { Trend } from '@netscript/charts/trend';
 *
 * export const Seats = (props: { used: number; seats: number }) => (
 *   <p>
 *     {props.used} of {props.seats} seats
 *     <Trend values={[props.used]} part={props.used / props.seats} suggest='meter' />
 *   </p>
 * );
 * ```
 *
 * @param props The values and the form.
 * @returns The drawing, or nothing in the form `none`.
 */
export function Trend(props: TrendProps): ChartContent {
  const { values: raw, before: rawBefore = [], label, tone = 1 } = props;
  const form = useForm('trend', FORMS, props.form, props.suggest);
  const curve = useCurve(props.curve);
  const values = raw.map(readNumber);
  const before = rawBefore.map(readNumber);
  useProblems(
    label ?? 'Trend',
    () => [unreadableText('values', raw, values), unreadableText('before', rawBefore, before)],
    [raw, rawBefore],
  );
  if (form === 'none') return null;

  const lines = form === 'line' || form === 'area';
  // A bar shows an amount, so its scale holds zero.
  const known = values.filter((value) => value !== null);
  const high = Math.max(0, ...known);
  const low = Math.min(0, ...known);
  const last = values.findLastIndex((value) => value !== null);
  const end = values[last];

  return (
    <span
      class='ns-plot'
      data-scope='plot'
      data-chart='trend'
      data-form={form}
      data-tone={tone}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={variables({
        '--q': within(props.part ?? (end != null && high > 0 ? end / high : 0)),
        '--was': props.was === undefined ? undefined : within(props.was),
        '--count': values.length,
        '--zero': form === 'bars' && high > low ? -low / (high - low) : undefined,
      })}
    >
      {form === 'bars' && values.map((value, i) => (
        <i
          key={i}
          data-fill={value !== null && value < 0 ? 'down' : 'up'}
          data-dim={i !== last || undefined}
          hidden={value === null}
          style={variables({ '--h': Math.abs(value ?? 0) / (high - low || 1) })}
        />
      ))}
      {form === 'ruler' && <i data-fill='end' />}
      {form === 'ruler' && props.was !== undefined && <i data-part='was' />}
      {form === 'meter' && <i data-part='meter' />}
      {lines && <Line values={values} before={before} curve={curve} area={form === 'area'} />}
    </span>
  );
}
