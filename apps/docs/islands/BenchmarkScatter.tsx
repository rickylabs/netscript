import { Scatter } from '@netscript/charts/scatter';
import type { VNode } from 'preact';

export interface BenchmarkScatterPoint {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface BenchmarkScatterProps {
  readonly title: string;
  readonly data: readonly BenchmarkScatterPoint[];
  readonly xLabel: string;
  readonly yLabel: string;
  readonly highlightStacks?: boolean;
}

const FORMAT: Intl.NumberFormatOptions = { maximumFractionDigits: 3 };

function stackFocus({ name }: BenchmarkScatterPoint): 1 | 2 | undefined {
  return name === 'NetScript-next' ? 1 : name === 'NetScript-stable' ? 2 : undefined;
}

/** Interactive scatter plot island with pointer, touch and keyboard point inspection. */
export default function BenchmarkScatter(
  { title, data, xLabel, yLabel, highlightStacks }: BenchmarkScatterProps,
): VNode {
  return (
    <Scatter
      title={title}
      data={data}
      name='name'
      focus={highlightStacks ? stackFocus : undefined}
      x='x'
      y='y'
      xLabel={xLabel}
      yLabel={yLabel}
      format={FORMAT}
    />
  );
}
