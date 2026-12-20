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
  const indexes = [y, than].map((column) => {
    const index = model.series.findIndex(({ props }) => props.y === column);
    if (index >= 0) return index;
    throw new Error(
      `<Between> found no line of the column "${column}". Add a Line or an Area with y='${column}'.`,
    );
  });
  const [first, second] = indexes.map((index) => model.series[index]);
  const part = (name: string, outer: number) => {
    // A chart can have several of these marks, and each one needs its own ids.
    const own = id + name + indexes.join('-');
    return (
      <Shape model={model} series={first} id={`${own}a`} base={outer} part='region'>
        <Shape model={model} series={second} id={`${own}b`} base={-outer} part={name} />
      </Shape>
    );
  };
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
