import {
  type Curves,
  curvesAt,
  placeOf,
  redirect,
  REST,
  SETTLED,
  type Track,
} from '../model/spring.ts';

/** Whether the reader wants to see results without movement. */
export function prefersStillness(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Moves all tracks of a chart with one clock. */
export interface Motion {
  /** The present values of the two shared curves. */
  curves: Curves;
  moving: boolean;
  /** The present place of a track. */
  at(track: Track): number;
  /**
   * Send tracks to new ends. They share one clock, so all of them start again together.
   *
   * @param rest Put them there at once.
   */
  move(changes: readonly (readonly [track: Track, to: number])[], rest: boolean): void;
  /** Stop without another frame, because the chart is gone. */
  stop(): void;
}

/**
 * Create the clock of a chart.
 *
 * @param draw Draws one frame. `rest` is true for the last one.
 */
export function createMotion(draw: (rest: boolean) => void): Motion {
  let start = 0;
  let frame = 0;
  /** Draw the place at a time in seconds, or the end. */
  const show = (time: number) => {
    const rest = time > SETTLED;
    motion.curves = rest ? REST : curvesAt(time);
    motion.moving = !rest;
    draw(rest);
    // `draw` can remove the chart, and then nothing moves any more.
    if (motion.moving) {
      frame = requestAnimationFrame((now) => show(Math.max(0, now - start) / 1000));
    }
  };
  const motion: Motion = {
    curves: REST,
    moving: false,
    at: (track) => placeOf(track, motion.curves),
    move(changes, rest) {
      const now = performance.now();
      const curves = motion.moving ? curvesAt((now - start) / 1000) : REST;
      for (const [track, to] of changes) redirect(track, to, curves);
      start = now;
      cancelAnimationFrame(frame);
      show(rest || prefersStillness() ? Infinity : 0);
    },
    stop() {
      cancelAnimationFrame(frame);
      motion.moving = false;
    },
  };
  return motion;
}
