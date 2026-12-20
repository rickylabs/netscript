import type { TargetedPointerEvent, VNode } from 'preact';
import { useRef } from 'preact/hooks';
import type { ChartContent } from '../../domain/content.ts';
import type { BrushProps } from '../../domain/marks.ts';
import { type LooseRow, readAmount } from '../../domain/rows.ts';
import { linePath, reduceSeries } from '../../model/path.ts';
import { highest } from '../../model/reading.ts';
import { inBrowser, useAwake } from '../../runtime/environment.ts';
import { variables } from '../../runtime/style.ts';
import { type AxisContext, markOf } from '../create-mark.ts';
import '../../styles/marks.sheet.ts';

/** The highest value leaves a little room to the edge of the overview. */
const HEIGHT = 0.86;

/** The overview has its own scale: 0 is the first row and 1 is the last one. */
function Overview(
  { chart, y }: BrushProps<LooseRow> & { readonly chart: AxisContext },
): VNode {
  const { model, messages } = chart;
  const [first, last] = model.shown;
  const end = model.rows.length - 1;
  const awake = useAwake();
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<{ x: number; way: 1 | -1; first: number; last: number } | undefined>(
    undefined,
  );
  // Without rows, the place stays, so nothing jumps when the data arrives.
  if (end < 1) return <div data-part='brush' data-tone='1' />;
  const starts = model.band ? model.from : model.at;
  const ends = model.band ? model.to : model.at;
  const at = (place: number) => (place - starts[0]) / (ends[end] - starts[0]);
  const values = model.rows.map((row) => readAmount(row, y));
  const low = -highest(values.map((value) => value === null ? null : -value));
  const size = highest(values) - low || 1;
  const height = (value: number) => (value - low) / size * HEIGHT;
  const drawn = reduceSeries(values);
  const path = linePath(
    drawn.map((row) => at(model.at[row])),
    drawn.map((row) => values[row] === null ? null : height(values[row])),
    { curve: 'smooth', base: height(0) },
  );
  const show = (from: number, to: number, moving = true) =>
    chart.show(model.view(from, to), moving);
  const slider = (name: string, value: number, choose: (row: number) => void) => (
    <input
      type='range'
      min={0}
      max={end}
      value={value}
      aria-label={name}
      aria-valuetext={model.label(value)}
      onInput={(event) => choose(Number(event.currentTarget.value))}
      onChange={() => show(first, last, false)}
    />
  );
  const drag = (event: PointerEvent) => {
    const start = held.current;
    const element = box.current;
    if (!start || !element) return;
    const rows = Math.round(
      start.way * (event.clientX - start.x) / (element.clientWidth || 1) * end,
    );
    const by = Math.max(-start.first, Math.min(end - start.last, rows));
    if (start.first + by !== first) show(start.first + by, start.last + by);
  };
  return (
    <div
      ref={box}
      data-part='brush'
      data-tone='1'
      style={variables({ '--from': at(starts[first]), '--to': at(ends[last]) })}
    >
      <svg viewBox='0 -1000 1000 1000' preserveAspectRatio='none' aria-hidden='true'>
        <path d={path} />
      </svg>
      <i
        data-part='window'
        {...inBrowser({
          onPointerDown(event: TargetedPointerEvent<HTMLElement>) {
            event.currentTarget.setPointerCapture(event.pointerId);
            const way = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
            held.current = { x: event.clientX, way, first, last };
          },
          onPointerMove: drag,
          // This event follows the end of a movement and also its interruption.
          onLostPointerCapture() {
            held.current = undefined;
            show(first, last, false);
          },
        })}
      />
      {awake && slider(messages.firstValue, first, (row) => show(Math.min(row, last - 1), last))}
      {awake && slider(messages.lastValue, last, (row) => show(first, Math.max(row, first + 1)))}
    </div>
  );
}

/**
 * Show the whole axis in small. Two sliders choose the part that the chart shows.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 * import { Brush } from '@netscript/charts/marks';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations'>
 *     <Sent.Line y='invitations' label='Sent' />
 *     <Brush<Day> y='invitations' />
 *   </Sent.Root>
 * );
 * ```
 *
 * @param props The column that the overview draws.
 */
export const Brush: <Row>(props: BrushProps<Row>) => ChartContent = /* @__PURE__ */ markOf(
  'Brush',
  Overview,
  'below',
);
