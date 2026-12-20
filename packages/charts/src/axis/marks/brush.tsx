import type { TargetedPointerEvent, VNode } from 'preact';
import { useRef } from 'preact/hooks';
import type { ChartContent } from '../../domain/content.ts';
import type { BrushProps } from '../../domain/marks.ts';
import { type LooseRow, readAmount } from '../../domain/rows.ts';
import { linePath, reduceSeries } from '../../model/path.ts';
import { extentOf } from '../../model/reading.ts';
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
  // Moves the window while a pointer holds it.
  const drag = useRef<(x: number) => void>(undefined);
  // Without rows, the place stays, so nothing jumps when the data arrives.
  if (end < 1) return <div data-part='brush' data-tone='1' />;
  const starts = model.band ? model.from : model.at;
  const ends = model.band ? model.to : model.at;
  const at = (place: number) => (place - starts[0]) / (ends[end] - starts[0]);
  const values = model.rows.map((row) => readAmount(row, y));
  const { low, size } = extentOf(values);
  const height = (value: number) => (value - low) / size * HEIGHT;
  const drawn = reduceSeries(values);
  const path = linePath(
    drawn.map((row) => at(model.at[row])),
    drawn.map((row) => values[row] === null ? null : height(values[row])),
    { curve: 'smooth', base: height(0) },
  );
  const show = (from: number, to: number, moving: boolean) =>
    chart.show(model.view(from, to), moving);
  const slider = (name: string, value: number, viewOf: (row: number) => [number, number]) => {
    // Firefox sends both events before the chart is drawn again, so each one reads the slider.
    const move = (moving: boolean) => (event: { readonly currentTarget: HTMLInputElement }) =>
      show(...viewOf(Number(event.currentTarget.value)), moving);
    return (
      <input
        type='range'
        min={0}
        max={end}
        value={value}
        aria-label={name}
        aria-valuetext={model.label(value)}
        onInput={move(true)}
        onChange={move(false)}
      />
    );
  };
  return (
    <div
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
          onPointerDown({ currentTarget, pointerId, clientX }: TargetedPointerEvent<HTMLElement>) {
            currentTarget.setPointerCapture(pointerId);
            // Without a width, for example in a closed panel, no distance moves the window.
            const width = currentTarget.parentElement!.getBoundingClientRect().width || Infinity;
            const way = getComputedStyle(currentTarget).direction === 'rtl' ? -end : end;
            let before = 0;
            drag.current = (x) => {
              const rows = Math.round((x - clientX) / width * way);
              const by = Math.max(-first, Math.min(end - last, rows));
              if (by !== before) show(first + by, last + by, true);
              before = by;
            };
          },
          onPointerMove: ({ clientX }: PointerEvent) => drag.current?.(clientX),
          // This event follows the end of a movement and also its interruption.
          onLostPointerCapture() {
            drag.current = undefined;
            show(first, last, false);
          },
        })}
      />
      {awake && slider(messages.firstValue, first, (row) => [Math.min(row, last - 1), last])}
      {awake && slider(messages.lastValue, last, (row) => [first, Math.max(row, first + 1)])}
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
