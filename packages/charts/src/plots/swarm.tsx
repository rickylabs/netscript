/**
 * `Swarm` shows every single value as a dot, in one row for each group.
 *
 * @example
 * ```tsx
 * import { Swarm } from '@netscript/charts/swarm';
 *
 * export const Answers = (props: { stable: number[]; next: number[] }) => (
 *   <Swarm
 *     title='Time to answer'
 *     description='Milliseconds, one dot for each request'
 *     groups={[
 *       { name: 'Stable', values: props.stable, tone: 'quiet' },
 *       { name: 'Next', values: props.next },
 *     ]}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { fill, SWARM_ENGLISH } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import { readNumber } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure, Keys } from '../figure/chart-figure.tsx';
import { Levels } from '../figure/labels.tsx';
import { valueTicks } from '../model/axes/value-ticks.ts';
import { between, longestOf, rangeOf } from '../model/figure-rows.ts';
import { levelPlaces } from '../model/label-places.ts';
import { useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/swarm.sheet.ts';

/**
 * One row of {@link Swarm}.
 *
 * @example
 * ```ts
 * import type { SwarmGroup } from '@netscript/charts/swarm';
 *
 * const group: SwarmGroup = { name: 'Next', values: [12, 14, 14, 19, 41], tone: 1 };
 * ```
 */
export interface SwarmGroup {
  /** The name of the row. */
  readonly name: string;
  /** Every value, in any order. */
  readonly values: readonly number[];
  /** The color. The next one of the theme by default. */
  readonly tone?: Tone;
}

/**
 * The properties of {@link Swarm}.
 *
 * @example
 * ```ts
 * import type { SwarmProps } from '@netscript/charts/swarm';
 *
 * const chart: SwarmProps = {
 *   title: 'Time to answer',
 *   groups: [{ name: 'Next', values: [12, 14, 14, 19, 41] }],
 *   max: 40,
 * };
 * ```
 */
export interface SwarmProps extends ChartProps {
  /** The groups in the order in which they stand. Together they can have 2,000 values. */
  readonly groups: readonly SwarmGroup[];
  /** The scale ends here. A higher value stands at the edge. */
  readonly max?: number;
}

/** The places along a row. Values closer than one of them stand above each other. */
const PLACES = 70;
/** A row has room for this many dots above each other before they come closer. */
const ROOM = 11;
/** The browser needs too long to draw more dots. */
const MOST_DOTS = 2000;
const LONGEST = 8;

/** The value in the middle, or between the two in the middle. */
function medianOf(sorted: readonly number[]): number | null {
  if (!sorted.length) return null;
  const half = sorted.length / 2;
  return sorted[Math.ceil(half) - 1] / 2 + sorted[Math.floor(half)] / 2;
}

/**
 * Show every single value. Dots with the same value stand above each other, and a line marks the
 * median of each group.
 *
 * @example
 * ```tsx
 * import { Swarm } from '@netscript/charts/swarm';
 *
 * interface Team {
 *   name: string;
 *   days: number[];
 * }
 *
 * export const Replies = (props: { teams: Team[] }) => (
 *   <Swarm
 *     title='Days until a member replies'
 *     groups={props.teams.map((team) => ({ name: team.name, values: team.days, tone: 1 }))}
 *     max={30}
 *   />
 * );
 * ```
 *
 * @param props The groups with their values.
 * @returns A figure with the chart.
 */
export function Swarm(props: SwarmProps): ChartContent {
  const { title, groups } = props;
  const texts = useTexts(props);
  const amounts = amountsOf(texts, LONGEST);
  const messages = useMessages(SWARM_ENGLISH, props.messages);
  const sorted = groups.map(({ values }) =>
    values.map(readNumber).filter((value): value is number => value !== null)
      .sort((a, b) => a - b)
  );
  const count = sorted.reduce((sum, { length }) => sum + length, 0);
  const dropped = groups.reduce((sum, { values }) => sum + values.length, 0) - count;
  useProblems(
    title,
    () => [
      dropped > 0 && `Values that are not numbers: ${dropped}. The chart leaves them out.`,
      count > MOST_DOTS &&
      `The chart draws ${count} dots. More than 2,000 can slow down the page. Use Spread for them.`,
    ],
    [groups],
  );
  const [lowest, highest] = rangeOf(sorted.flatMap((own) => [own[0] ?? null, own.at(-1) ?? null]));
  const low = Math.min(0, lowest);
  const max = Number.isFinite(props.max) && Number(props.max) > low ? Number(props.max) : undefined;
  const steps = valueTicks(low, max ?? Math.max(0, highest), 5);
  const from = steps[0];
  const to = max ?? steps[steps.length - 1];
  const ticks = steps.filter((tick) => tick <= to);
  const at = (value: number) => between(value, from, to);

  const piles = sorted.map((own) => {
    const full = new Map<number, number>();
    const dots = own.map((value) => {
      const place = Math.round(at(value) * PLACES);
      const before = full.get(place) ?? 0;
      full.set(place, before + 1);
      // The first dot of a place stands in the middle, and the next ones below and above it.
      return [place, before % 2 ? -(before + 1) / 2 : before / 2];
    });
    return { dots, most: rangeOf([...full.values()])[1] };
  });
  // All rows have the same scale, so a group with more values is also the higher one.
  const tall = Math.max(ROOM, rangeOf(piles.map(({ most }) => most))[1] + 1);
  const medians = sorted.map(medianOf);
  return (
    <ChartFigure
      {...props}
      chart='swarm'
      empty={!count}
      content={groups}
      style={variables({ '--digits': longestOf(medians.map(amounts.text)) })}
    >
      {() => (
        <>
          <Keys items={[{ label: messages.median, kind: 'line', tone: 'ink' }]} />
          <div data-part='scale' data-levels>
            <Levels labels={levelPlaces(texts.labels(ticks), ticks.map(at))} />
            <ol data-part='rows'>
              {groups.map(({ name, tone }, i) => {
                const own = sorted[i];
                const median = medians[i];
                return (
                  <li key={i} data-i={i} data-tone={tone ?? i % 8 + 1}>
                    <span data-part='name'>
                      <bdi>{name}</bdi>
                    </span>
                    <div data-part='lane' aria-hidden='true'>
                      {median !== null && (
                        <i data-part='middle' style={variables({ '--x': at(median) })} />
                      )}
                      <svg viewBox={`0 ${-tall / 2} 1000 ${tall}`} preserveAspectRatio='none'>
                        {
                          /* A line without a length has two round ends, so it stays a circle when
                          the browser stretches the drawing. */
                        }
                        <path
                          d={piles[i].dots.map(([x, y]) =>
                            `M${Math.round(x / PLACES * 1e4) / 10} ${y}h.01`
                          ).join('')}
                          vector-effect='non-scaling-stroke'
                        />
                      </svg>
                    </div>
                    <b aria-hidden='true'>{amounts.text(median)}</b>
                    <span class='ns-plot-words'>
                      {fill(messages.group, {
                        count: texts.count(own.length),
                        low: texts.full(own[0]),
                        high: texts.full(own.at(-1)),
                        median: texts.full(median),
                      })}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}
    </ChartFigure>
  );
}
