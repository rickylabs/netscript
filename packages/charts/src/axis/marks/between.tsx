import type { VNode } from 'preact';
import type { ChartContent } from '../../domain/content.ts';
import type { BetweenProps } from '../../domain/marks.ts';
import type { LooseRow } from '../../domain/rows.ts';
import { type AxisContext, markOf } from '../create-mark.ts';
import { Shape } from './shape.tsx';
import '../../styles/marks.sheet.ts';

// Far outside every plot, in axis units.
const FAR = 60;

function BetweenLines(
  { chart: { model, id }, y, than }: BetweenProps<LooseRow> & { readonly chart: AxisContext },
): VNode {
  const first = model.series.find((series) => series.props.y === y);
  const second = model.series.find((series) => series.props.y === than);
  if (!first || !second) {
    const column = first ? than : y;
    throw new Error(
      `<Between> found no line of the column "${column}". Add a Line or an Area with y='${column}'.`,
    );
  }
  // A chart can have several of these marks, and each one needs its own ids.
  const own = `${id}${model.series.indexOf(first)}-${model.series.indexOf(second)}`;
  const part = (name: string, outer: number) => (
    <Shape model={model} series={first} id={`${own}${name}1`} base={outer} part='region'>
      <Shape model={model} series={second} id={`${own}${name}2`} base={-outer} part={name} />
    </Shape>
  );
  return (
    <div
      data-part='series'
      data-kind='between'
      data-tone={first.tone}
      data-off={first.off || second.off || undefined}
    >
      {part('over', -FAR)}
      {part('below', FAR)}
    </div>
  );
}

/**
 * Fill the gap between two lines of the chart. It looks different where the first one is lower.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 * import { Between } from '@netscript/charts/marks';
 *
 * interface Day {
 *   day: Date;
 *   accepted: number;
 *   declined: number;
 * }
 * const Answers = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Answers.Root data={props.days} x='day' title='Answers'>
 *     <Between<Day> y='accepted' than='declined' />
 *     <Answers.Line y='accepted' label='Accepted' />
 *     <Answers.Line y='declined' label='Declined' tone='quiet' />
 *   </Answers.Root>
 * );
 * ```
 *
 * @param props The columns of the two lines. The chart must also draw both lines.
 */
export const Between: <Row>(props: BetweenProps<Row>) => ChartContent = /* @__PURE__ */ markOf(
  'Between',
  BetweenLines,
);
