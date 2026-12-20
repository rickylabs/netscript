import type { VNode } from 'preact';
import type { Benchmark } from '../../content/drawings.ts';
import { Box, COLOURS, Drawing, type DrawingSize, Label } from './shapes.tsx';

const ROW = 34;
const START = 132;

/** One bar for each framework, with its number. */
export function BenchmarkDrawing({ benchmark }: { benchmark: Benchmark }): VNode {
  return (
    <>
      <Bars benchmark={benchmark} size='medium' width={760} longest={564} />
      <Bars benchmark={benchmark} size='phone' width={358} longest={162} />
      <p class='docs-caption'>{benchmark.measure}</p>
    </>
  );
}

function Bars({ benchmark: { measure, values }, size, width, longest }: {
  benchmark: Benchmark;
  size: DrawingSize;
  width: number;
  longest: number;
}): VNode {
  const most = Math.max(...values.map(({ value }) => value));
  const list = values.map(({ name, value }) => `${name} ${value.toLocaleString('en-US')}`);
  return (
    <Drawing
      size={size}
      width={width}
      height={values.length * ROW + 4}
      label={`${measure}: ${list.join(', ')}`}
    >
      {values.map(({ name, value, own }, index) => {
        const y = index * ROW;
        const bar = { x: START, y: y + 7, width: value / most * longest, height: 14 };
        return (
          <g key={name}>
            <Label x={0} y={y + 19} size={14} fill={own ? undefined : COLOURS.muted} strong={own}>
              {name}
            </Label>
            {own
              ? <Box {...bar} side='signal' fill={COLOURS.signal} />
              : <rect {...bar} fill={COLOURS.bar} />}
            <Label x={START + bar.width + 10} y={y + 19} size={14} strong={own}>
              {value.toLocaleString('en-US')}
            </Label>
          </g>
        );
      })}
    </Drawing>
  );
}
