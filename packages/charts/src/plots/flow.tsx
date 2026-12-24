/**
 * `Flow` shows where things go from one step to the next. The height of a band is its value.
 *
 * @example
 * ```tsx
 * import { Flow } from '@netscript/charts/flow';
 *
 * export const Invitations = () => (
 *   <Flow
 *     title='What happens to invitations'
 *     links={[
 *       { from: 'Sent', to: 'Opened', value: 820 },
 *       { from: 'Sent', to: 'Not opened', value: 180 },
 *       { from: 'Opened', to: 'Joined', value: 610 },
 *       { from: 'Opened', to: 'Declined', value: 210 },
 *     ]}
 *     tone={(name) => name === 'Joined' ? 1 : undefined}
 *   />
 * );
 * ```
 *
 * @module
 */
import type { ChartContent } from '../domain/content.ts';
import type { Tone } from '../domain/marks.ts';
import { fill, FLOW_ENGLISH } from '../domain/messages.ts';
import type { ChartProps } from '../domain/root.ts';
import { readNumber } from '../domain/rows.ts';
import { amountsOf } from '../figure/amount.tsx';
import { ChartFigure } from '../figure/chart-figure.tsx';
import { longestOf } from '../model/figure-rows.ts';
import { type FlowBand, type FlowNode, flowPlaces } from '../model/links.ts';
import { useCurve, useMessages } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useProblems } from '../runtime/use-problems.ts';
import { useTexts } from '../runtime/use-texts.ts';
import '../styles/flow.sheet.ts';

/**
 * One way from a name to another one in {@link Flow}.
 *
 * @example
 * ```ts
 * import type { FlowLink } from '@netscript/charts/flow';
 *
 * const link: FlowLink = { from: 'Sent', to: 'Opened', value: 820 };
 * ```
 */
export interface FlowLink {
  /** Where the way starts. The same name always means the same place. */
  readonly from: string;
  /** Where the way leads. It cannot lead back to a name before it. */
  readonly to: string;
  /** How many take this way. A value above zero, or the link has no band. */
  readonly value: number | null;
}

/**
 * The properties of {@link Flow}.
 *
 * @example
 * ```ts
 * import type { FlowProps } from '@netscript/charts/flow';
 *
 * const chart: FlowProps = {
 *   title: 'What happens to invitations',
 *   links: [{ from: 'Sent', to: 'Opened', value: 820 }],
 *   tone: (name) => name === 'Opened' ? 1 : 'quiet',
 * };
 * ```
 */
export interface FlowProps extends ChartProps {
  /** The ways from each name to the next ones. */
  readonly links: readonly FlowLink[];
  /** The color of a name and of the ways that lead to it. A name without one is quiet. */
  readonly tone?: (name: string) => Tone | undefined;
}

/** The longest number below a name. */
const LONGEST = 9;
/** A drawing with more levels than this can be wider than a phone. */
const NARROW_LEVELS = 3;
/** How far the only level in the middle moves to the end on a phone, where the first names are long. */
const LEAN = 0.2;
/** A band that is lower than this is a line without the pattern of the theme. In rem. */
const THIN = 0.3;

/** The outline of a band in a box of 1,000 by 1,000. Without a smooth curve, it has corners. */
function outline({ y0, y1, height }: FlowBand, smooth: boolean): string {
  const [a, b, c, d] = [y0, y1, y1 + height, y0 + height].map((y) => Math.round(y * 1e4) / 10);
  return smooth
    ? `M0 ${a}C500 ${a} 500 ${b} 1000 ${b}V${c}C500 ${c} 500 ${d} 0 ${d}Z`
    : `M0 ${a}H150L850 ${b}H1000V${c}H850L150 ${d}H0Z`;
}

/**
 * Show where things go. Names stand in levels from the start to the end, and a band between two of
 * them is as high as its value. A screen reader gets a list of all links.
 *
 * @example
 * ```tsx
 * import { Flow, type FlowLink } from '@netscript/charts/flow';
 *
 * export const Plans = (props: { changes: FlowLink[] }) => (
 *   <Flow
 *     title='Where members go from each plan'
 *     links={props.changes}
 *     messages={{ link: 'From {from} to {to}: {value} members' }}
 *   />
 * );
 * ```
 *
 * @param props The links and their colors.
 * @returns A figure with the chart.
 */
export function Flow(props: FlowProps): ChartContent {
  const { title, links, tone } = props;
  const texts = useTexts(props);
  const amounts = amountsOf(texts, LONGEST);
  const messages = useMessages(FLOW_ENGLISH, props.messages);
  const smooth = useCurve() === 'smooth';
  const { nodes, bands, levels, tall, empty, back } = flowPlaces(links);
  useProblems(
    title,
    () => [
      empty > 0 &&
      `Links without a number above zero: ${empty}. They have a text for screen readers and no band.`,
      back > 0 &&
      `Links that lead back to a name before them: ${back}. They have no band. Give the later step ` +
        'a name of its own, for example "Invited again".',
    ],
    [links],
  );
  const toneOf = (name: string): Tone => tone ? tone(name) ?? 'quiet' : 1;
  const textOf = ({ from, to, value }: FlowLink) =>
    fill(messages.link, {
      from,
      to,
      value: readNumber(value) === null ? messages.missing : texts.full(value),
    });
  const last = Math.max(levels - 1, 1);
  const longestIn = (level: number) =>
    longestOf(
      nodes.flatMap((node) => node.level === level ? [node.name, amounts.text(node.sum)] : []),
    );
  /** A name with fewer ways to it than from it stands before its mark, so it covers the fewest bands. */
  const isBefore = (node: FlowNode) =>
    bands.filter(({ to }) => to === node).length < bands.filter(({ from }) => from === node).length;
  return (
    <ChartFigure {...props} chart='flow' empty={!bands.length} content={links}>
      {(blank, id) => {
        const wide = levels > NARROW_LEVELS && !blank;
        return (
          <>
            <div
              data-part='scroll'
              tabIndex={wide ? 0 : undefined}
              role={wide ? 'region' : undefined}
              aria-labelledby={wide ? `${id}t` : undefined}
            >
              <div
                data-part='flow'
                aria-hidden='true'
                style={variables({
                  '--levels': last,
                  '--lean': last === 2 ? LEAN : undefined,
                  '--tall': tall,
                  '--first': longestIn(0),
                  '--letters': longestIn(levels - 1),
                  '--word': longestOf(
                    nodes.flatMap(({ level, name }) => level === last ? name.split(/\s/) : []),
                  ),
                })}
              >
                {bands.map((band) => (
                  <svg
                    key={band.link}
                    data-part='band'
                    data-tone={toneOf(band.to.name)}
                    data-thin={band.height * tall < THIN || undefined}
                    viewBox='0 0 1000 1000'
                    preserveAspectRatio='none'
                    style={variables({
                      '--x': band.from.level / last,
                      '--w': (band.to.level - band.from.level) / last,
                    })}
                  >
                    <path d={outline(band, smooth)}>
                      <title>{textOf(links[band.link])}</title>
                    </path>
                  </svg>
                ))}
                {nodes.map((node) => (
                  <div
                    key={node.name}
                    data-part='node'
                    data-last={node.level === levels - 1 || undefined}
                    data-before={isBefore(node) ? node.level : undefined}
                    data-tone={toneOf(node.name)}
                    style={variables({
                      '--word': longestOf(node.name.split(/\s/)),
                      '--x': node.level / last,
                      '--w': 1 / last,
                      '--y': node.y,
                      '--h': node.height,
                    })}
                  >
                    <i />
                    <p>
                      <bdi>{node.name}</bdi>
                      <b>{amounts.text(node.sum)}</b>
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <ul class='ns-plot-words'>
              {links.map((link, i) => <li key={i}>{textOf(link)}</li>)}
            </ul>
          </>
        );
      }}
    </ChartFigure>
  );
}
