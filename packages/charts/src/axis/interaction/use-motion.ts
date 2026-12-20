import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { AxisRange, ChartModel } from '../../model/chart-model.ts';
import { round } from '../../model/path.ts';
import { still, type Track } from '../../model/spring.ts';
import { createMotion, type Motion } from '../../runtime/motion.ts';
import { outline, points } from '../marks/shape.tsx';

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

type Change = readonly [track: Track, to: number];
/** The rows of each series. A bar has a track for each of its two ends, and a point has one. */
type Marks = ReadonlyMap<string, readonly (readonly Track[])[]>;

interface Moving {
  readonly motion: Motion;
  model: ChartModel;
  /** The ends of both axes in the order of {@link AXES}, and the number in the heading. */
  readonly ends: readonly Track[];
  marks: Marks;
}

const AXES = ['--y0', '--y1', '--x0', '--x1'];
const BAR_VARIABLES = ['--dl', '--vl', '--dh', '--vh'];

/** Give each mark its tracks. A row that was there before keeps them and gets new ends. */
function follow(model: ChartModel, before: Moving | undefined, changes: Change[]): Marks {
  const earlier = new Map(before?.model.keys.map((key, row) => [key, row]));
  return new Map(model.series.map(({ key, kind, low, high }) => {
    const old = before?.marks.get(key);
    const rows = high.map((top, row) => {
      const tracks = old?.[earlier.get(model.keys[row]) ?? -1];
      const ends = kind === 'bar' ? [low[row], top ?? low[row]] : [top ?? NaN];
      return ends.map((end, i) => {
        // A new bar grows from its lower edge, and a new point stands where it belongs.
        const track = tracks?.[i] ?? still(before ? ends[0] : end);
        if (Number.isNaN(track.to) || Number.isNaN(end)) return still(end);
        changes.push([track, end]);
        return track;
      });
    });
    return [key, rows];
  }));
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
    const changes: Change[] = [];
    const goals = [...model.y, ...model.x, total ?? 0];
    if (!state || state.model.units.name !== model.units.name) {
      // Days and names count in different units, so nothing can move from one to the other.
      state?.motion.stop();
      visible.current = model.x;
      moving.current = {
        motion: createMotion((rest) => draw(element, rest)),
        model,
        ends: goals.map(still),
        marks: follow(model, undefined, changes),
      };
      return;
    }
    const { motion, model: before } = state;
    if (before === model) return;

    const marks = follow(model, state, changes);
    goals.forEach((goal, i) => {
      const track = state.ends[i];
      // The horizontal axis follows a finger or a pointer at once.
      if (dragging.current && (i === 2 || i === 3)) Object.assign(track, still(goal));
      else changes.push([track, goal]);
    });
    state.model = model;
    state.marks = marks;
    if (!live) visible.current = model.x;
    const same = changes.every(([track, to]) => track.to === to);
    const sameHeight = model.y[0] === before.y[0] && model.y[1] === before.y[1];
    // A rolling window moves with the clock. Its values need the spring when their axis changes.
    const rest = !motion.moving && (same || live && total === undefined && sameHeight);
    if (!rest && root.current) root.current.dataset.entered = '';
    motion.move(changes, rest);
    if (!motion.moving) return;
    for (const bar of element.querySelectorAll<HTMLElement>('[data-bar]')) {
      const [low, high] = marks.get(bar.dataset.bar ?? '')?.[Number(bar.dataset.row)] ?? [];
      if (!high) continue;
      bar.dataset.move = '';
      [low.distance, low.speed, high.distance, high.speed].forEach((value, i) =>
        bar.style.setProperty(BAR_VARIABLES[i], String(round(value)))
      );
    }
  }, [model]);

  function draw(element: HTMLElement, rest: boolean): void {
    const state = moving.current;
    if (!state) return;
    const { motion, model, ends, marks } = state;
    const { live, total } = current.current;
    const write = (name: string, value: number) =>
      element.style.setProperty(name, String(round(value)));
    write('--a', motion.curves.a);
    write('--b', motion.curves.b);
    // The clock writes the horizontal axis of a live chart.
    AXES.slice(0, live ? 2 : 4).forEach((name, i) => write(name, motion.at(ends[i])));
    if (!live) visible.current = [motion.at(ends[2]), motion.at(ends[3])];
    if (total !== undefined) {
      const number = root.current?.querySelector('[data-part="value"]')?.firstChild;
      const value = rest ? ends[4].to : Math.round(motion.at(ends[4]));
      if (number) number.nodeValue = model.full(value);
    }
    for (const series of model.series) {
      const tracks = marks.get(series.key);
      if (series.kind === 'bar' || !tracks) continue;
      if (!rest && !tracks.some(([track]) => track.distance || track.speed)) continue;
      const values = series.high.map((value, row) =>
        value === null ? null : motion.at(tracks[row][0])
      );
      for (const path of element.querySelectorAll<SVGPathElement>('[data-path]')) {
        if (path.dataset.path !== series.key) continue;
        const { base, alone } = path.dataset;
        const line = outline(model, series, base ? Number(base) : undefined, values);
        path.setAttribute('d', alone ? points(line) : line);
      }
    }
    if (!rest) return;
    // The variables of a bar only count while it has the attribute.
    for (const bar of element.querySelectorAll<HTMLElement>('[data-move]')) delete bar.dataset.move;
  }
}
