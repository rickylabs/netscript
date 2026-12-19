import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { AxisRange, ChartModel, Series } from '../../model/chart-model.ts';
import { round } from '../../model/path.ts';
import { still, type Track } from '../../model/spring.ts';
import { Motion } from '../../runtime/motion.ts';
import { barKey } from '../marks/bars.tsx';
import { outline } from '../marks/shape.tsx';

/** What the movement of a chart needs. */
export interface MotionOptions {
  readonly root: RefObject<HTMLElement | null>;
  readonly frame: RefObject<HTMLElement | null>;
  readonly model: ChartModel;
  /** The present range of the horizontal axis. A movement changes it without a render. */
  readonly visible: { current: AxisRange };
  /** A finger or a pointer moves the axis, so it follows at once. */
  readonly dragging: { readonly current: boolean };
  /** A clock moves the axis. */
  readonly live: boolean;
  /** The number in the heading, when the chart computes it. */
  readonly total: number | undefined;
}

interface Moving {
  readonly motion: Motion;
  model: ChartModel;
  x: [Track, Track];
  readonly y: readonly [Track, Track];
  readonly total: Track;
  /** Two tracks for a bar, and one for each point of a line. */
  marks: Map<string, readonly Track[]>;
}

const pair = ([from, to]: AxisRange): [Track, Track] => [still(from), still(to)];
const BAR_VARIABLES = ['--dl', '--vl', '--dh', '--vh'];

/** Where the marks of a model stand, without a movement. */
function tracksOf(model: ChartModel): Map<string, readonly Track[]> {
  const marks = new Map<string, readonly Track[]>();
  for (const series of model.series) {
    if (series.kind !== 'bar') {
      marks.set(series.key, series.high.map((value) => still(value ?? NaN)));
      continue;
    }
    model.keys.forEach((key, row) => {
      const low = series.low[row];
      marks.set(barKey(series, key), [still(low), still(series.high[row] ?? low)]);
    });
  }
  return marks;
}

/**
 * Move a chart from one model to the next one.
 *
 * A movement writes variables and paths to the elements of the chart. It never renders the marks,
 * so a frame costs a few numbers.
 */
export function useMotion(options: MotionOptions): void {
  const { root, frame, model, visible, dragging, live, total } = options;
  const moving = useRef<Moving | undefined>(undefined);
  const current = useRef(options);
  current.current = options;

  useEffect(() => () => moving.current?.motion.stop(), []);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const state = moving.current;
    if (!state || state.model.units.name !== model.units.name) {
      // Days and names count in different units, so nothing can move from one to the other.
      state?.motion.stop();
      visible.current = model.x;
      moving.current = {
        motion: new Motion((rest) => draw(element, rest)),
        model,
        x: pair(model.x),
        y: pair(model.y),
        total: still(total ?? 0),
        marks: tracksOf(model),
      };
      return;
    }
    if (state.model === model) return;

    const before = state.model;
    const changes: (readonly [Track, number])[] = [
      [state.y[0], model.y[0]],
      [state.y[1], model.y[1]],
      [state.total, total ?? 0],
    ];
    if (dragging.current) state.x = pair(model.x);
    else changes.push([state.x[0], model.x[0]], [state.x[1], model.x[1]]);
    const marks = tracksOf(model);
    const earlier = new Map(before.keys.map((key, row) => [key, row]));
    for (const series of model.series) {
      if (series.kind === 'bar') keepBars(series, state, marks, changes);
      else keepPoints(series, state, earlier, marks, changes);
    }
    state.model = model;
    state.marks = marks;
    visible.current = live ? visible.current : model.x;
    const same = changes.every(([track, to]) => track.to === to);
    const sameHeight = model.y[0] === before.y[0] && model.y[1] === before.y[1];
    // A rolling window moves with the clock. Its values need the spring when their axis changes.
    if (!state.motion.moving && (same || live && total === undefined && sameHeight)) {
      for (const [track, to] of changes) Object.assign(track, still(to));
      return;
    }
    if (root.current) root.current.dataset.entered = '';
    state.motion.move(changes);
    if (!state.motion.moving) return;
    for (const bar of element.querySelectorAll<HTMLElement>('[data-bar]')) {
      const tracks = marks.get(bar.dataset.bar ?? '');
      if (!tracks) continue;
      const [low, high] = tracks;
      bar.dataset.move = '';
      [low.distance, low.speed, high.distance, high.speed].forEach((value, i) =>
        bar.style.setProperty(BAR_VARIABLES[i], String(round(value)))
      );
    }
  }, [model]);

  function keepBars(
    series: Series,
    { marks: before }: Moving,
    marks: Map<string, readonly Track[]>,
    changes: (readonly [Track, number])[],
  ): void {
    model.keys.forEach((rowKey, row) => {
      const key = barKey(series, rowKey);
      const low = series.low[row];
      // A new bar grows from its lower edge.
      const tracks = before.get(key) ?? [still(low), still(low)];
      marks.set(key, tracks);
      changes.push([tracks[0], low], [tracks[1], series.high[row] ?? low]);
    });
  }

  function keepPoints(
    series: Series,
    { marks: before }: Moving,
    earlier: ReadonlyMap<string, number>,
    marks: Map<string, readonly Track[]>,
    changes: (readonly [Track, number])[],
  ): void {
    const old = before.get(series.key);
    marks.set(
      series.key,
      series.high.map((value, row) => {
        const track = old?.[earlier.get(model.keys[row]) ?? -1];
        if (!track || Number.isNaN(track.to) || value === null) return still(value ?? NaN);
        changes.push([track, value]);
        return track;
      }),
    );
  }

  function draw(element: HTMLElement, rest: boolean): void {
    const state = moving.current;
    if (!state) return;
    const { motion, model, x, y, marks } = state;
    const write = (name: string, value: number) =>
      element.style.setProperty(name, String(round(value)));
    write('--a', motion.curves.a);
    write('--b', motion.curves.b);
    write('--y0', motion.at(y[0]));
    write('--y1', motion.at(y[1]));
    if (!current.current.live) {
      visible.current = [motion.at(x[0]), motion.at(x[1])];
      write('--x0', visible.current[0]);
      write('--x1', visible.current[1]);
    }
    if (current.current.total !== undefined) {
      const number = root.current?.querySelector('[data-part="value"]')?.firstChild;
      const value = rest ? state.total.to : Math.round(motion.at(state.total));
      if (number) number.nodeValue = model.full(value);
    }
    for (const series of model.series) {
      const tracks = marks.get(series.key);
      if (series.kind === 'bar' || !tracks) continue;
      if (!rest && !tracks.some((track) => track.distance || track.speed)) continue;
      const values = series.high.map((value, row) =>
        value === null ? null : motion.at(tracks[row])
      );
      for (const path of element.querySelectorAll<SVGPathElement>('[data-path]')) {
        if (path.dataset.path !== series.key) continue;
        const { base } = path.dataset;
        path.setAttribute('d', outline(model, series, base ? Number(base) : undefined, values));
      }
    }
    if (!rest) return;
    for (const bar of element.querySelectorAll<HTMLElement>('[data-move]')) {
      delete bar.dataset.move;
      for (const name of BAR_VARIABLES) bar.style.removeProperty(name);
    }
  }
}
