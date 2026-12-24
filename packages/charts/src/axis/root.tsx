import type { VNode } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ENGLISH } from '../domain/messages.ts';
import type { RootProps } from '../domain/root.ts';
import type { LooseRow } from '../domain/rows.ts';
import { createChartLink } from '../domain/state.ts';
import { Heading } from '../figure/heading.tsx';
import type { AxisRange } from '../model/chart-model.ts';
import { columnsOf, leadText, linesOf, totalOf } from '../model/point.ts';
import { findProblems, problemText } from '../model/problems.ts';
import { restingRow } from '../model/reading.ts';
import { propsOf } from '../model/series.ts';
import { textRows } from '../model/text-rows.ts';
import { useChartId } from '../runtime/chart-id.ts';
import { DEVELOPMENT, useAwake, warnInDevelopment } from '../runtime/environment.ts';
import { useSameForm } from '../runtime/same-form.ts';
import { useCurve, useMessages, useSharedSettings } from '../runtime/settings.ts';
import { variables } from '../runtime/style.ts';
import { type AxisContext, type HeldMark, heldMarks, places } from './create-mark.ts';
import { useLeaving } from './interaction/use-leaving.ts';
import { useModel, type View } from './interaction/use-model.ts';
import { useMotion } from './interaction/use-motion.ts';
import { seriesMark } from './marks/series.tsx';
import { legend } from './parts/legend.tsx';
import { marked } from './parts/marked.tsx';
import { axes, Plot } from './parts/plot.tsx';
import { ValueTable } from './parts/value-table.tsx';
import '../styles/base.sheet.ts';
import '../styles/axis.sheet.ts';

/**
 * The chart that holds marks. `createChart` gives it the type of a row.
 *
 * A pointer passes many rows, and only the plot is rendered again for each of them.
 */
export function Root(props: RootProps<LooseRow>): VNode {
  const { title, live, children, rest } = props;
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
  const [link] = useState(createChartLink);

  // The app moves the view itself when it listens to changes.
  const [moved, setMoved] = useState<View>();
  const view = props.onView ? props.view : moved ?? props.view;
  useEffect(() => setMoved(undefined), [JSON.stringify(props.view)]);

  const marks = useMemo(() => heldMarks(children), [children]);
  const model = useModel(props, { view, curve, locale, timeZone }, marks, hidden);
  const id = useChartId(root, title, props.id, () => [
    title,
    props.form,
    model.keys[0],
    model.series.map(({ key, values }) => [key, values]),
  ]);
  // The constant never changes while a page runs, so the order of the hooks stays the same.
  if (DEVELOPMENT) {
    useMemo(() => {
      const [first, last] = model.shown;
      for (const problem of findProblems(props, marks, last - first + 1)) {
        warnInDevelopment(title, problemText(problem));
      }
    }, [props.data, props.x, props.scale, marks, title]);
  }

  const wish = props.status ?? 'ready';
  const status = model.empty && wish === 'ready' ? 'empty' : wish;
  const blank = model.empty || status !== 'ready' && status !== 'partial';

  const [sum] = propsOf(marks, 'total');
  const total = sum && totalOf(model, sum, locale);
  const computed = props.figure === undefined;
  useMotion({
    root,
    frame,
    model,
    visible,
    dragging,
    live: live !== undefined,
    total: computed && !blank ? total?.value : undefined,
  });

  const rows = textRows(marks, rest !== undefined);
  const context = {
    ...places(model),
    model,
    messages,
    show(next: View, moving: boolean): void {
      dragging.current = moving;
      (props.onView ?? setMoved)(next);
    },
  } satisfies Partial<AxisContext>;
  const drawn = (slot: HeldMark['slot']) =>
    marks.map((mark, i) =>
      mark.slot === slot &&
      mark.draw?.(mark.props, { ...context, id: `${id}m${i}`, above: rows.marks[i] }, i)
    );
  const xTicks = useLeaving(model.xTicks, model.units.name);
  const yTicks = useLeaving(model.yTicks, model.units.name);
  const resting = !rest || blank ? -1 : restingRow(model, rest);
  const columns = columnsOf(model, model.series, messages);
  const toggle = (key: string) =>
    setHidden((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const heading = live !== undefined ? 'time' : model.kind === 'time' ? 'date' : 'name';
  const [custom] = propsOf(marks, 'readout');
  const moves = live !== undefined && awake;

  return (
    <figure
      ref={root}
      id={props.id && id}
      class='ns-plot'
      data-scope='plot'
      data-part='root'
      data-chart='axes'
      data-form={props.form}
      data-state='idle'
      data-axis={model.band ? 'band' : 'point'}
      data-status={status}
      aria-labelledby={`${id}t`}
      aria-busy={status === 'loading' || undefined}
      style={variables({
        '--rows': rows.count || undefined,
        '--lines': linesOf(model, columns, messages),
      })}
    >
      <Heading
        {...props}
        id={id}
        pause={moves && !blank && (
          <button
            type='button'
            data-part='pause'
            aria-pressed={paused}
            onClick={() => setPaused(!paused)}
          >
            {paused ? messages.resume : messages.pause}
          </button>
        )}
        figure={props.figure ?? (total && model.full(total.value))}
        change={computed ? total?.change : undefined}
        note={props.note ?? total?.label}
        blank={blank}
      />
      {legend(
        columns,
        {
          between: propsOf(marks, 'between').flatMap(({ label }) => label ?? []),
          rule: propsOf(marks, 'rule').filter(({ y }) => !Number.isNaN(model.toY(y ?? NaN)))
            .map(({ label }) => label),
        },
        awake,
        toggle,
      )}
      {axes(
        frame,
        model,
        blank,
        xTicks,
        yTicks,
        <Plot
          {...{ root, frame, visible, model, messages, locale, title, live, paused, awake, blank }}
          link={props.link ?? link}
          resting={resting}
          marked={resting >= 0 && marked(
            model,
            resting,
            rows.marked,
            <>
              <b>{leadText(model, resting)}</b> <bdi>{model.label(resting)}</bdi>
            </>,
          )}
          below={drawn('below')}
          custom={custom?.children}
        >
          {model.series.map((series, i) => seriesMark(model, series, `${id}s${i}`))}
          {drawn('plot')}
        </Plot>,
      )}
      {status !== 'ready' && (
        <div data-part='message' role={status === 'unavailable' ? 'alert' : 'status'}>
          <bdi>{props.message ?? messages[status]}</bdi>
        </div>
      )}
      {props.footer && (
        <div data-part='footer'>
          <bdi>{props.footer}</bdi>
        </div>
      )}
      {!blank && (
        <ValueTable
          {...{ id, marks, model, columns, messages, locale }}
          heading={props.xLabel ?? messages[heading]}
          lazy={moves}
        />
      )}
    </figure>
  );
}
