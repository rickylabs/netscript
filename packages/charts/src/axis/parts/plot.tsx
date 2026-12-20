import type { ComponentChildren, RefObject, VNode } from 'preact';
import { useEffect } from 'preact/hooks';
import { type AxisMessages, fill } from '../../domain/messages.ts';
import type { ChartModel } from '../../model/chart-model.ts';
import { pointAt, pointText, stackSum } from '../../model/point.ts';
import { inView, placeOf, topOf } from '../../model/reading.ts';
import { rowStyle, variables } from '../../runtime/style.ts';
import { useRedraw } from '../../runtime/use-redraw.ts';
import type { LeavingTick } from '../interaction/use-leaving.ts';
import { type LiveWindowOptions, useLiveWindow } from '../interaction/use-live-window.ts';
import { type ReadingOptions, useReading } from '../interaction/use-reading.ts';
import { readout, type ReadoutContent } from './readout.tsx';

interface PlotProps extends ReadingOptions, LiveWindowOptions {
  readonly messages: AxisMessages;
  readonly locale: string;
  readonly title: string;
  /** A reader has stopped the live chart. */
  readonly paused: boolean;
  /** Whether the script runs. Before that, the plot has no controls. */
  readonly awake: boolean;
  readonly blank: boolean;
  /** The row that the chart marks before anyone points at it, or -1. */
  readonly resting: number;
  /** The text at that row. */
  readonly marked: ComponentChildren;
  /** The marks under the axis. */
  readonly below: ComponentChildren;
  /** The app draws the readout itself. */
  readonly custom?: ReadoutContent;
  readonly children: ComponentChildren;
}

/** The place of a reader: a line with a dot at each series, or the column behind the bars. */
function cursor(
  model: ChartModel,
  row: number,
  part: 'cursor' | 'pin' | 'column',
  rest?: boolean,
): VNode {
  return (
    <div data-part={part} data-rest={rest || undefined} style={rowStyle(model, row)}>
      {part !== 'column' && model.series.map((series) => {
        const { key, kind, tone, off, high, props } = series;
        const value = high[row];
        // The head of a stem becomes a dot like the one of a line. A bar is strong as a whole.
        return (kind !== 'bar' || props.shape === 'slim') && !off && value !== null && (
          <i
            key={key}
            data-part='dot'
            data-tone={tone}
            style={variables({ '--v': placeOf(model.y, series, value) })}
          />
        );
      })}
    </div>
  );
}

/** The value and the position, written on the axes. A theme shows it in place of the readout. */
function cross(model: ChartModel, row: number): VNode {
  const value = stackSum(model.lead, row);
  return (
    <div
      data-part='cross'
      aria-hidden='true'
      style={rowStyle(model, row, { '--v': topOf(model, row) })}
    >
      {value !== null && (
        <b>
          <bdi>{model.short(value)}</bdi>
        </b>
      )}
      <span>
        <bdi>{model.label(row)}</bdi>
      </span>
    </div>
  );
}

/** The drawing, and everything that a reader does on it. Each step of a reader renders it again. */
export function Plot(props: PlotProps): VNode {
  const { model, messages, link, awake, resting } = props;
  const redraw = useRedraw();
  useEffect(() => link.listen(redraw), [link]);
  const { row, pin, held, pointer, keys } = useReading(props);
  useLiveWindow(props, held || props.paused);
  const point = row < 0 ? undefined : pointAt(model, messages, props.locale, row, pin);
  const [first, last] = model.shown;
  const read = row < 0 ? resting : row;
  return (
    <>
      <div data-part='plot' {...pointer}>
        <div data-part='marks' aria-hidden='true'>
          {row >= 0 && model.band && cursor(model, row, 'column')}
          {props.children}
        </div>
        <div data-part='over' aria-hidden='true'>
          {pin !== row && inView(model, pin) && cursor(model, pin, 'pin')}
          {inView(model, read) && cursor(model, read, 'cursor', row < 0)}
          {inView(model, resting) && props.marked}
        </div>
        {row >= 0 && cross(model, row)}
        {awake && !props.blank && (
          <input
            data-part='keys'
            type='range'
            min={first}
            max={last}
            value={row < 0 ? last : row}
            aria-label={fill(messages.values, { title: props.title })}
            aria-valuetext={point ? pointText(point, messages) : model.label(last)}
            {...keys}
          />
        )}
      </div>
      {props.below}
      {awake && readout(model, messages, row, point, props.custom)}
    </>
  );
}

/** The labels of one axis. The stylesheet hides the ones that have no room. */
const labels = (ticks: readonly LeavingTick[], axis: '--u' | '--v') =>
  ticks.map(({ key, at, text, room, leaving }) => (
    <span key={key} data-leaving={leaving} data-min={room} style={variables({ [axis]: at })}>
      {text}
    </span>
  ));

/** The two axes. The stylesheet computes every position from the four numbers of the frame. */
export function axes(
  frame: RefObject<HTMLDivElement | null>,
  model: ChartModel,
  blank: boolean,
  xTicks: readonly LeavingTick[],
  yTicks: readonly LeavingTick[],
  children: ComponentChildren,
): VNode {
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
