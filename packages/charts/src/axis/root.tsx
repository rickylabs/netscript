import type { RefObject, VNode } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ENGLISH, fill } from '../domain/messages.ts';
import type { RootProps } from '../domain/root.ts';
import type { LooseRow } from '../domain/rows.ts';
import { createChartLink } from '../domain/state.ts';
import type { AxisRange } from '../model/chart-model.ts';
import { columnsOf, leadText, pointAt, pointText, totalOf } from '../model/point.ts';
import { findProblems, problemText } from '../model/problems.ts';
import { restingRow } from '../model/reading.ts';
import { propsOf } from '../model/series.ts';
import { textRows } from '../model/text-rows.ts';
import { useChartId } from '../runtime/chart-id.ts';
import { DEVELOPMENT, useAwake, warnInDevelopment } from '../runtime/environment.ts';
import { useCurve, useMessages, useSharedSettings } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { useRedraw } from '../runtime/use-redraw.ts';
import { type AxisContext, type HeldMark, heldMarks, places } from './create-mark.ts';
import { useLeaving } from './interaction/use-leaving.ts';
import { useLiveWindow } from './interaction/use-live-window.ts';
import { useModel, type View } from './interaction/use-model.ts';
import { useMotion } from './interaction/use-motion.ts';
import { useReading } from './interaction/use-reading.ts';
import { SeriesMark } from './marks/series.tsx';
import { Heading } from './parts/heading.tsx';
import { Legend } from './parts/legend.tsx';
import { Marked } from './parts/marked.tsx';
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
    const { dataset } = root.current ?? {};
    const served = dataset?.form;
    if (!dataset || !form || served === form) return;
    if (DEVELOPMENT) {
      warnInDevelopment(
        title,
        `The server drew the form "${served}", and the browser "${form}". Put <ChartProvider> around ` +
          'every page and <ChartScope> around a deferred part, or set the property form of this chart.',
      );
    }
    // The figure keeps working: from here on, it has the form of the browser.
    dataset.form = form;
  }, []);
}

/** The chart that holds marks. `createChart` gives it the type of a row. */
export function Root(props: RootProps<LooseRow>): VNode {
  const { title, live, data, x, scale, children } = props;
  const shared = useSharedSettings();
  const messages = useMessages(ENGLISH, props.messages);
  const curve = useCurve(props.curve);
  const locale = props.locale ?? shared.locale ?? 'en';
  const timeZone = props.timeZone ?? shared.timeZone;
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
  useEffect(() => setMoved(undefined), [JSON.stringify(props.view)]);

  const marks = useMemo(() => heldMarks(children), [children]);
  const model = useModel({ ...props, view, curve, locale, timeZone }, marks, hidden);
  const id = useChartId(root, title, props.id, () => [
    title,
    props.form,
    model.keys[0],
    model.series.map(({ key, values }) => [
      key,
      values.length,
      values.reduce<number>((sum, value) => sum + (value ?? 0), 0),
    ]),
  ]);
  useMemo(() => {
    if (!DEVELOPMENT) return;
    for (const problem of findProblems({ data, x, scale }, marks)) {
      warnInDevelopment(title, problemText(problem));
    }
  }, [data, x, scale, marks, title]);

  const [own] = useState(createChartLink);
  const link = props.link ?? own;
  const redraw = useRedraw();
  useEffect(() => link.listen(redraw), [link]);
  const reading = useReading({ root, frame, model, link, visible });
  const { row, pin, held } = reading;

  const wish = props.status ?? 'ready';
  const status = model.empty && wish === 'ready' ? 'empty' : wish;
  const blank = model.empty || status !== 'ready' && status !== 'partial';
  const point = row < 0 ? undefined : pointAt(model, messages, locale, row, pin);

  const total = useMemo(() => {
    const [mark] = propsOf(marks, 'total');
    return mark && totalOf(model, mark, locale);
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

  // A pointer passes many rows. Only what depends on the row is rendered again for each of them.
  const rows = useMemo(() => textRows(marks, props.rest !== undefined), [marks, props.rest]);
  const choose = useRef<AxisContext['show']>(undefined);
  choose.current = (next, moving) => {
    dragging.current = moving;
    (props.onView ?? setMoved)(next);
  };
  const drawing = useMemo(
    () =>
      model.series.map((series, i) => (
        <SeriesMark key={series.key} model={model} series={series} id={`${id}s${i}`} />
      )),
    [model, id],
  );
  const [above, below] = useMemo(() => {
    const context = {
      ...places(model),
      model,
      messages,
      show: (...view: Parameters<AxisContext['show']>) => choose.current?.(...view),
    };
    const extra = (slot: HeldMark['slot']) =>
      marks.map((mark, i) =>
        mark.slot === slot &&
        mark.draw?.(mark.props, { ...context, id: `${id}m${i}`, above: rows.marks[i] }, i)
      );
    return [extra('plot'), extra('below')];
  }, [model, marks, messages, id]);
  const resting = !props.rest || blank ? -1 : restingRow(model, props.rest);
  const marked = useMemo(
    () =>
      resting >= 0 && (
        <Marked key={model.keys[resting]} model={model} row={resting} above={rows.marked}>
          <b>{leadText(model, resting)}</b> {model.label(resting)}
        </Marked>
      ),
    [model, resting, rows],
  );

  const columns = useMemo(() => columnsOf(model), [model]);
  const toggle = (key: string) =>
    setHidden((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const legend = useMemo(() => {
    const rules = propsOf(marks, 'rule')
      .filter(({ y }) => y !== undefined && !Number.isNaN(model.toY(y)));
    return <Legend columns={columns} rules={rules} awake={awake} toggle={toggle} />;
  }, [model, awake]);
  const heading = live !== undefined ? 'time' : model.kind === 'time' ? 'date' : 'name';
  const { xLabel = messages[heading] } = props;
  const lazy = live !== undefined && awake;
  const table = useMemo(
    () => <ValueTable {...{ id, model, columns, messages, locale, lazy }} heading={xLabel} />,
    [id, model, messages, xLabel, lazy],
  );
  const xTicks = useLeaving(model.xTicks, model.units.name);
  const yTicks = useLeaving(model.yTicks, model.units.name);
  const [custom] = propsOf(marks, 'readout');
  const pause = live !== undefined && awake && !blank && (
    <button
      type='button'
      data-part='pause'
      aria-pressed={paused}
      onClick={() => setPaused(!paused)}
    >
      {paused ? messages.resume : messages.pause}
    </button>
  );

  return (
    <figure
      ref={root}
      id={props.id}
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
      style={rows.count ? variables({ '--rows': rows.count }) : undefined}
    >
      <Heading
        id={id}
        title={title}
        description={props.description}
        actions={props.actions}
        pause={pause}
        figure={props.figure ?? (total && model.full(total.value))}
        change={props.figure === undefined ? total?.change : undefined}
        note={props.note ?? total?.label}
        blank={blank}
      />
      {legend}
      <Frame frame={frame} model={model} blank={blank} xTicks={xTicks} yTicks={yTicks}>
        <Plot
          model={model}
          reading={reading}
          resting={resting}
          marked={marked}
          keys={awake && !blank
            ? {
              name: fill(messages.values, { title }),
              text: point ? pointText(point, messages) : model.label(model.shown[1]),
            }
            : undefined}
        >
          {drawing}
          {above}
        </Plot>
        {below}
        {awake && (
          <Readout
            model={model}
            messages={messages}
            row={row}
            point={point}
            custom={custom?.children}
          />
        )}
      </Frame>
      {status !== 'ready' && (
        <div data-part='message' role={status === 'unavailable' ? 'alert' : 'status'}>
          {props.message ?? messages[status]}
        </div>
      )}
      {props.footer && <div data-part='footer'>{props.footer}</div>}
      {!blank && table}
    </figure>
  );
}
