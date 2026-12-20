import type { ComponentChildren, RefObject, VNode } from 'preact';
import type { ChartModel } from '../../model/chart-model.ts';
import { stackSum } from '../../model/point.ts';
import { inView, placeOf, topOf } from '../../model/reading.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import type { LeavingTick } from '../interaction/use-leaving.ts';
import type { Reading } from '../interaction/use-reading.ts';

interface PlotProps {
  readonly model: ChartModel;
  readonly reading: Reading;
  /** The row that the chart marks before anyone points at it, or -1. */
  readonly resting: number;
  /** The text at that row. */
  readonly marked: ComponentChildren;
  /** The slider for the keys: its name and its present value as text. Only in the browser. */
  readonly keys?: { readonly name: string; readonly text: string };
  readonly children: ComponentChildren;
}

/** The place of a reader: a line with a dot at each series, or the column behind the bars. */
function Cursor({ model, row, part, rest }: {
  readonly model: ChartModel;
  readonly row: number;
  readonly part: 'cursor' | 'pin' | 'column';
  readonly rest?: boolean;
}): VNode {
  return (
    <div data-part={part} data-rest={rest || undefined} style={rowStyle(model, row)}>
      {part !== 'column' && model.series.map((series) => {
        const { key, kind, tone, off } = series;
        const value = series.high[row];
        if (kind === 'bar' || off || value === null) return null;
        const style = variables({ '--v': placeOf(model.y, series, value) });
        return <i key={key} data-part='dot' data-tone={tone} style={style} />;
      })}
    </div>
  );
}

/** The value and the position, written on the axes. A theme shows it in place of the readout. */
function Cross({ model, row }: { readonly model: ChartModel; readonly row: number }): VNode {
  const value = stackSum(model.lead, row);
  return (
    <div
      data-part='cross'
      aria-hidden='true'
      style={rowStyle(model, row, { '--v': topOf(model, row) })}
    >
      {value !== null && <b>{model.short(value)}</b>}
      <span>{model.label(row)}</span>
    </div>
  );
}

/** The drawing, and everything that a reader does on it. */
export function Plot(props: PlotProps): VNode {
  const { model, reading, resting, marked, keys, children } = props;
  const { row, pin } = reading;
  const [first, last] = model.shown;
  const read = row < 0 ? resting : row;
  return (
    <div data-part='plot' {...reading.pointer}>
      <div data-part='marks' aria-hidden='true'>
        {row >= 0 && model.band && <Cursor model={model} row={row} part='column' />}
        {children}
      </div>
      <div data-part='over' aria-hidden='true'>
        {pin !== row && inView(model, pin) && <Cursor model={model} row={pin} part='pin' />}
        {inView(model, read) && <Cursor model={model} row={read} part='cursor' rest={row < 0} />}
        {inView(model, resting) && marked}
      </div>
      {row >= 0 && <Cross model={model} row={row} />}
      {keys && (
        <input
          data-part='keys'
          type='range'
          min={first}
          max={last}
          value={row < 0 ? last : row}
          aria-label={keys.name}
          aria-valuetext={keys.text}
          {...reading.keys}
        />
      )}
    </div>
  );
}

/** The labels of one axis. The stylesheet hides the ones that have no room. */
const labels = (ticks: readonly LeavingTick[], axis: '--u' | '--v') =>
  ticks.map(({ key, at, text, room, leaving }) => (
    <span key={key} data-leaving={leaving} data-min={room} style={variables({ [axis]: at })}>
      {text}
    </span>
  ));

interface FrameProps {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly model: ChartModel;
  readonly blank: boolean;
  readonly xTicks: readonly LeavingTick[];
  readonly yTicks: readonly LeavingTick[];
  readonly children: ComponentChildren;
}

/** The two axes. The stylesheet computes every position from the four numbers of the frame. */
export function Frame({ frame, model, blank, xTicks, yTicks, children }: FrameProps): VNode {
  const { x, y } = model;
  const range = { '--x0': x[0], '--x1': x[1], '--y0': y[0], '--y1': y[1] };
  return (
    <div ref={frame} data-part='frame' aria-hidden={blank || undefined} style={variables(range)}>
      <div data-part='grid' aria-hidden='true'>
        {yTicks.map(({ key, at, leaving }) => (
          <i
            key={key}
            data-leaving={leaving}
            data-zero={key === '0' || undefined}
            style={variables({ '--v': at })}
          />
        ))}
      </div>
      <div data-part='axis-y' aria-hidden='true'>{labels(yTicks, '--v')}</div>
      <div data-part='axis-x' aria-hidden='true'>{labels(xTicks, '--u')}</div>
      {children}
    </div>
  );
}
