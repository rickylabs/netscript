import type { RefObject, VNode } from 'preact';
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { fill } from '../domain/messages.ts';
import type { ReadoutPoint, RootProps } from '../domain/root.ts';
import type { LooseRow } from '../domain/rows.ts';
import { createChartLink } from '../domain/state.ts';
import type { AxisRange } from '../model/chart-model.ts';
import { columnsOf, listedSeries, pointAt, pointText, totalOf } from '../model/point.ts';
import { propsOf } from '../model/series.ts';
import { useChartId } from '../runtime/chart-id.ts';
import { inBrowser, useAwake, warnInDevelopment } from '../runtime/environment.ts';
import { useCurve, useMessages, useSharedSettings } from '../runtime/settings.ts';
import { type AxisContext, type HeldMark, heldMarks, places } from './create-mark.ts';
import { useLeaving } from './interaction/use-leaving.ts';
import { useLiveWindow } from './interaction/use-live-window.ts';
import { useModel, type View, viewKey } from './interaction/use-model.ts';
import { useMotion } from './interaction/use-motion.ts';
import { useReading } from './interaction/use-reading.ts';
import { SeriesMark } from './marks/series.tsx';
import { Heading, Status } from './parts/heading.tsx';
import { Legend } from './parts/legend.tsx';
import { Frame, Plot } from './parts/plot.tsx';
import { Readout } from './parts/readout.tsx';
import { ValueTable } from './parts/value-table.tsx';
import '../styles/base.sheet.ts';
import '../styles/axis.sheet.ts';

/**
 * Warn when an island chose another form than the server. Hydration keeps the attributes of the
 * server, so the marks of one form would get the styles of the other one.
 */
function useSameForm(
  root: RefObject<HTMLElement | null>,
  title: string,
  form: string | undefined,
): void {
  useEffect(() => {
    const served = root.current?.dataset.form;
    if (!root.current || served === form) return;
    warnInDevelopment(
      title,
      `the server rendered the form "${served}" and the browser "${form}". Put <ChartProvider> ` +
        'around every page, or set the same form on the chart.',
    );
    // The figure keeps working: from here on, it has the form of the browser.
    if (form) root.current.dataset.form = form;
  }, []);
}

/** The chart that holds marks. `createChart` gives it the type of a row. */
export function Root(props: RootProps<LooseRow>): VNode {
  const { title, live } = props;
  const shared = useSharedSettings();
  const messages = useMessages(props.messages);
  const curve = useCurve(props.curve);
  const locale = props.locale ?? shared.locale ?? 'en';
  const timeZone = props.timeZone ?? shared.timeZone;
  const id = useChartId(title);
  const awake = useAwake();
  const root = useRef<HTMLElement>(null);
  useSameForm(root, title, props.form);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const visible = useRef<AxisRange>([0, 1]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [paused, setPaused] = useState(false);

  // The app moves the view itself when it listens to changes.
  const [moved, setMoved] = useState<View>();
  const view = props.onView ? props.view : moved ?? props.view;
  useEffect(() => setMoved(undefined), [viewKey(props.view)]);

  const marks = heldMarks(props.children);
  const model = useModel({ ...props, view, curve, locale, timeZone }, marks, hidden);
  for (const problem of model.problems) warnInDevelopment(title, problem);

  const [own] = useState(createChartLink);
  const link = props.link ?? own;
  const [, redraw] = useReducer((count: number, _: void) => count + 1, 0);
  useEffect(() => link.listen(() => redraw()), [link]);
  const reading = useReading({ root, frame, model, link, visible });
  const { row, pin, held } = reading;

  const status = props.status ?? (model.empty ? 'empty' : 'ready');
  const blank = status !== 'ready' && status !== 'partial';
  const none = !model.rows.length;
  const resting = !props.rest || none || model.empty
    ? -1
    : props.rest === 'peak'
    ? model.peak
    : model.shown[1];
  const read = row >= 0 ? row : resting;
  const point = read < 0 ? undefined : pointAt(model, messages, locale, read, pin);

  const total = useMemo(() => {
    const wish = propsOf(marks, 'total').at(0);
    return wish && totalOf(model, wish, locale);
  }, [model]);
  const counts = total && props.figure === undefined && !blank;
  useMotion({
    root,
    frame,
    model,
    visible,
    dragging,
    live: live !== undefined,
    total: counts ? total.value : undefined,
  });
  useLiveWindow({ frame, model, live, held: held || paused, visible });

  const context: AxisContext = {
    ...places(model),
    id,
    model,
    messages,
    row: read,
    show(next, moving): void {
      dragging.current = moving;
      (props.onView ?? setMoved)(next);
    },
  };
  const extra = (slot: HeldMark['slot']) =>
    marks.map((mark, i) => mark.slot === slot && mark.draw?.(mark.props, context, i));
  const drawing = useMemo(
    () =>
      model.series.map((series, i) => (
        <SeriesMark key={series.key} model={model} series={series} id={`${id}s${i}`} />
      )),
    [model, id],
  );
  const listed = listedSeries(model);
  const toggle = (key: string) =>
    setHidden((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      // The last series stays, because an empty chart says nothing.
      return next.size < listed.length ? next : before;
    });
  const xTicks = useLeaving(model.xTicks, model.units.name);
  const yTicks = useLeaving(model.yTicks, model.units.name);
  const custom = marks.find((mark) => mark.kind === 'readout')?.props as
    | { readonly children: (point: ReadoutPoint<LooseRow>) => VNode }
    | undefined;
  const heading = live !== undefined
    ? messages.time
    : model.kind === 'time'
    ? messages.date
    : messages.name;

  return (
    <figure
      ref={root}
      class='ns-plot'
      data-scope='plot'
      data-part='root'
      data-chart='axes'
      data-form={props.form}
      data-state={link.state.name}
      data-axis={model.band ? 'band' : 'point'}
      data-status={status}
      aria-labelledby={`${id}t`}
      aria-busy={status === 'loading' || undefined}
    >
      <Heading
        id={id}
        title={title}
        description={props.description}
        actions={(props.actions || live !== undefined && awake && !blank) && (
          <>
            {props.actions}
            {live !== undefined && awake && !blank && (
              <button
                type='button'
                data-part='pause'
                aria-pressed={paused}
                onClick={inBrowser(() => setPaused((before) => !before))}
              >
                {paused ? messages.resume : messages.pause}
              </button>
            )}
          </>
        )}
        figure={props.figure ?? (total && model.full(total.value))}
        change={props.figure === undefined ? total?.change : undefined}
        note={props.note ?? total?.label}
        blank={blank}
      />
      <Legend series={listed} awake={awake} toggle={toggle} />
      <Frame frame={frame} model={model} blank={blank} xTicks={xTicks} yTicks={yTicks}>
        <Plot
          model={model}
          reading={reading}
          row={read}
          point={point}
          ticks={yTicks}
          keys={awake && !none && !blank
            ? {
              name: fill(messages.values, { title }),
              text: point && row >= 0 ? pointText(point, messages) : model.label(model.shown[1]),
            }
            : undefined}
        >
          {drawing}
          {extra('plot')}
        </Plot>
        {extra('below')}
        {(awake || point) && (
          <Readout
            model={model}
            messages={messages}
            row={read}
            point={point}
            held={held}
            custom={custom?.children}
          />
        )}
      </Frame>
      <Status status={status} messages={messages}>{props.message}</Status>
      {props.footer && <div data-part='footer'>{props.footer}</div>}
      {!none && !blank && (
        <ValueTable
          id={id}
          model={model}
          columns={columnsOf(model, listed)}
          messages={messages}
          locale={locale}
          heading={props.xLabel ?? heading}
          lazy={live !== undefined && awake}
        />
      )}
    </figure>
  );
}
