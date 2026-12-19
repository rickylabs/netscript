import type { ComponentChildren, RefObject, VNode } from 'preact';
import type { ReadoutPoint } from '../../domain/root.ts';
import type { LooseRow } from '../../domain/rows.ts';
import type { ChartModel } from '../../model/chart-model.ts';
import { topOf } from '../../model/reading.ts';
import { leading } from '../../model/series.ts';
import { inBrowser } from '../../runtime/environment.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import type { LeavingTick } from '../interaction/use-leaving.ts';
import type { Reading } from '../interaction/use-reading.ts';

interface PlotProps {
  readonly model: ChartModel;
  readonly reading: Reading;
  /** The row of the readout. Without a reader, it can be the one that the chart shows before. */
  readonly row: number;
  readonly point: ReadoutPoint<LooseRow> | undefined;
  readonly ticks: readonly LeavingTick[];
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
      {part !== 'column' && model.series.map(({ key, kind, tone, off, high }) => {
        const value = high[row];
        if (kind === 'bar' || off || value === null) return null;
        return <i key={key} data-part='dot' data-tone={tone} style={variables({ '--v': value })} />;
      })}
    </div>
  );
}

/** The value and the position, written on the axes. A theme shows it in place of the readout. */
function Cross({ model, row, label }: {
  readonly model: ChartModel;
  readonly row: number;
  readonly label: string;
}): VNode {
  const lead = leading(model.series);
  const stack = model.series.filter((series) => series.stacked && !series.off);
  const value = lead?.stacked
    ? stack.reduce((sum, { values }) => sum + (values[row] ?? 0), 0)
    : lead?.values[row];
  return (
    <div
      data-part='cross'
      aria-hidden='true'
      style={{ ...rowStyle(model, row), ...variables({ '--v': topOf(model, row) }) }}
    >
      {value != null && <b>{model.short(value)}</b>}
      <span>{label}</span>
    </div>
  );
}

/** The drawing with its grid, and everything that a reader does on it. */
export function Plot(props: PlotProps): VNode {
  const { model, reading, row, point, ticks, keys, children } = props;
  const [first, last] = model.shown;
  const inView = (read: number) =>
    read >= 0 && model.at[read] >= model.x[0] && model.at[read] <= model.x[1];
  const comparing = point?.since !== undefined;
  return (
    <div
      data-part='plot'
      onPointerMove={inBrowser(reading.move)}
      onPointerDown={inBrowser(reading.down)}
      onClick={inBrowser(reading.click)}
      onPointerLeave={inBrowser(reading.leave)}
    >
      <div data-part='grid' aria-hidden='true'>
        {ticks.map(({ key, at, leaving }) => (
          <i
            key={key}
            data-leaving={leaving}
            data-zero={key === '0' || undefined}
            style={variables({ '--v': at })}
          />
        ))}
      </div>
      <div data-part='marks' aria-hidden='true'>
        {reading.row >= 0 && model.band && <Cursor model={model} row={reading.row} part='column' />}
        {children}
      </div>
      <div data-part='over' aria-hidden='true'>
        {comparing && inView(reading.pin) && <Cursor model={model} row={reading.pin} part='pin' />}
        {point && inView(row) && (
          <Cursor model={model} row={row} part='cursor' rest={reading.row < 0} />
        )}
      </div>
      {point && <Cross model={model} row={row} label={point.label} />}
      {keys && (
        <input
          data-part='keys'
          type='range'
          min={first}
          max={last}
          value={reading.row < 0 ? last : reading.row}
          aria-label={keys.name}
          aria-valuetext={keys.text}
          onFocus={inBrowser(reading.focus)}
          onInput={inBrowser((event) => reading.read(Number(event.currentTarget.value)))}
          onBlur={inBrowser(reading.blur)}
          onKeyDown={inBrowser(reading.key)}
        />
      )}
    </div>
  );
}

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
      <div data-part='axis-y' aria-hidden='true'>
        {yTicks.map(({ key, at, text, leaving }) => (
          <span key={key} data-leaving={leaving} style={variables({ '--v': at })}>{text}</span>
        ))}
      </div>
      {xTicks.length > 0 && (
        <div data-part='axis-x' aria-hidden='true'>
          {xTicks.map(({ key, at, text, room, leaving }) => (
            <span key={key} data-leaving={leaving} data-min={room} style={variables({ '--u': at })}>
              {text}
            </span>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}
