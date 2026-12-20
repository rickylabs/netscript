/**
 * `Radar` shows the profile of two or three things on several measures.
 *
 * @example
 * ```tsx
 * import { Radar } from '@netscript/charts/radar';
 *
 * export const Quality = () => (
 *   <Radar
 *     title='Service quality'
 *     measures={['Speed', 'Uptime', 'Support', 'Docs', 'Price']}
 *     series={[
 *       { name: 'This year', values: [0.9, 0.98, 0.7, 0.8, 0.6] },
 *       { name: 'Last year', values: [0.6, 0.95, 0.5, 0.4, 0.7], tone: 'quiet' },
 *     ]}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { RADAR_ENGLISH } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import { readNumber } from '../domain/rows.ts';
import { ChartFigure, Keys } from '../figure/chart-figure.tsx';
import { ValueText } from '../figure/value-rows.tsx';
import { DASH } from '../model/axes/number-texts.ts';
import { unreadableText } from '../model/figure-problems.ts';
import { within } from '../model/figure-rows.ts';
import { round } from '../model/path.ts';
import { useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/radar.sheet.ts';

/**
 * One thing that {@link Radar} compares.
 *
 * @example
 * ```ts
 * import type { RadarSeries } from '@netscript/charts/radar';
 *
 * const series: RadarSeries = {
 *   name: 'This year',
 *   values: [0.9, 0.98, null],
 *   text: ['90 ms', '98 %', 'not measured'],
 *   tone: 2,
 * };
 * ```
 */
export interface RadarSeries {
  /** The name in the legend. */
  readonly name: string;
  /** One value from 0 in the middle to 1 at the rim for each measure, or `null` for a gap. */
  readonly values: readonly (number | null)[];
  /** What stands beside each measure. The value as a percentage by default. */
  readonly text?: readonly string[];
  /** The color. The next one of the theme by default. */
  readonly tone?: Tone;
}

/**
 * The properties of {@link Radar}.
 *
 * @example
 * ```ts
 * import type { RadarProps } from '@netscript/charts/radar';
 *
 * const chart: RadarProps = {
 *   title: 'Service quality',
 *   measures: ['Speed', 'Uptime', 'Support'],
 *   series: [{ name: 'This year', values: [0.9, 0.98, 0.7] }],
 * };
 * ```
 */
export interface RadarProps extends ChartProps {
  /** The names of the measures, clockwise from the top. Three or more. */
  readonly measures: readonly string[];
  /** The things to compare. The shapes of more than three are hard to tell apart. */
  readonly series: readonly RadarSeries[];
}

/** More names than this have no room around the drawing. */
const MOST_NAMES = 8;
const MOST_SERIES = 3;
const KINDS = ['line', 'dash', 'dots'] as const;

/** The path through the known values. It only closes when no value is missing. */
function shapeOf(values: readonly (number | null)[]): string {
  const count = values.length;
  const gap = values.indexOf(null);
  let path = '';
  for (let n = 0, open = false; n < count; n++) {
    // The first point after a gap starts the path, so the one at the top joins its neighbour.
    const i = (gap + 1 + n) % count;
    const value = values[i];
    if (value !== null) path += `${open ? 'L' : 'M'}${pointAt(i / count, value)}`;
    open = value !== null;
  }
  return gap < 0 && path ? `${path}Z` : path;
}

/** The direction of a measure, clockwise from the top. */
const turnOf = (part: number) => [Math.sin(2 * Math.PI * part), -Math.cos(2 * Math.PI * part)];
/** A point in a box of 100 by 100. */
const pointAt = (part: number, radius: number) =>
  turnOf(part).map((side) => round(50 + side * radius * 50, 2)).join(' ');

/**
 * Show the profile of a few things on the same measures. A narrow chart has numbers at its corners
 * and the names in a table below.
 *
 * @example
 * ```tsx
 * import { Radar } from '@netscript/charts/radar';
 *
 * export const Plans = (props: { team: number[]; company: number[] }) => (
 *   <Radar
 *     title='Use of each plan'
 *     description='100% is the limit of the plan'
 *     measures={['Members', 'Storage', 'Invitations', 'Reports']}
 *     series={[{ name: 'Team', values: props.team }, { name: 'Company', values: props.company }]}
 *   />
 * );
 * ```
 *
 * @param props The measures and the values.
 * @returns A figure with the chart and a table of its values.
 */
export function Radar(props: RadarProps): ChartContent {
  const { title, measures, series } = props;
  const texts = useTexts(props);
  const messages = useMessages(RADAR_ENGLISH, props.messages);
  const count = measures.length;
  const raw = series.map(({ values }) => measures.map((_, i) => values[i]));
  const read = raw.map((own) => own.map(readNumber));
  const drawn = read.map((own) => own.map((value) => value === null ? null : within(value)));
  const outside = read.flat().filter((value) => value !== null && value !== within(value)).length;
  useProblems(
    title,
    () => [
      unreadableText('series', raw.flat(), read.flat()),
      outside > 0 &&
      `Values below 0 or above 1: ${outside}. They stand in the middle or at the rim. Divide each ` +
        'value by the highest one of its measure.',
      count > 0 && count < 3 &&
      `Measures: ${count}. A profile needs three or more. Use Compare or Ranking for fewer.`,
      series.length > MOST_SERIES &&
      `Series: ${series.length}. The shapes of more than three are hard to tell apart.`,
    ],
    [measures, series],
  );
  const toneOf = (i: number): Tone => series[i].tone ?? (i % 8 + 1) as Tone;
  const textOf = (i: number, j: number) =>
    series[i].text?.[j] ??
      (props.format || read[i][j] === null ? texts.full(raw[i][j]) : texts.percent(read[i][j]));
  return (
    <ChartFigure
      {...props}
      chart='radar'
      empty={read.flat().every((value) => value === null)}
      content={[measures, series]}
    >
      {() => (
        <>
          <Keys
            items={series.map(({ name }, i) => ({
              label: name,
              tone: toneOf(i),
              kind: KINDS[i % KINDS.length],
            }))}
          />
          <div
            data-part='radar'
            data-many={count > MOST_NAMES || undefined}
            aria-hidden='true'
          >
            <svg viewBox='0 0 100 100'>
              {[1, 0.75, 0.5, 0.25].map((radius) => (
                <path
                  key={radius}
                  data-part='ring'
                  d={shapeOf(measures.map(() => radius))}
                  vector-effect='non-scaling-stroke'
                />
              ))}
              {measures.map((_, j) => (
                <path
                  key={j}
                  data-part='ring'
                  d={`M50 50L${pointAt(j / count, 1)}`}
                  vector-effect='non-scaling-stroke'
                />
              ))}
              {drawn.map((own, i) => (
                <path
                  key={i}
                  data-part={own.includes(null) ? undefined : 'shape'}
                  data-kind={KINDS[i % KINDS.length]}
                  data-tone={toneOf(i)}
                  d={shapeOf(own)}
                  vector-effect='non-scaling-stroke'
                />
              ))}
            </svg>
            {drawn.map((own, i) =>
              own.map((value, j) => {
                if (value === null) return null;
                const [x, y] = turnOf(j / count);
                return (
                  <i
                    key={`${i} ${j}`}
                    data-part='dot'
                    data-tone={toneOf(i)}
                    style={variables({ '--x': 0.5 + x * value / 2, '--y': 0.5 - y * value / 2 })}
                  />
                );
              })
            )}
            {measures.map((measure, j) => {
              const [x, y] = turnOf(j / count);
              return (
                <p key={j} style={variables({ '--dx': x, '--dy': y })}>
                  <b data-part='place'>{texts.count(j + 1)}</b>
                  <bdi data-part='corner'>{measure}</bdi>
                  <b data-part='corner'>{series.map((_, i) => textOf(i, j)).join(', ')}</b>
                </p>
              );
            })}
          </div>
          <table data-part='measures'>
            <thead>
              <tr>
                <th scope='col'>
                  <bdi>{messages.measure}</bdi>
                </th>
                {series.map(({ name }, i) => (
                  <th key={i} scope='col'>
                    <bdi>{name}</bdi>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {measures.map((measure, j) => (
                <tr key={j}>
                  <th scope='row'>
                    <b data-part='place' aria-hidden='true'>{texts.count(j + 1)}</b>
                    <bdi>{measure}</bdi>
                  </th>
                  {series.map((_, i) => (
                    <td key={i}>
                      <ValueText text={textOf(i, j) || DASH} missing={messages.missing} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </ChartFigure>
  );
}
