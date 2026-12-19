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
export class Motion {
  /** The present values of the two shared curves. */
  curves: Curves = REST;
  moving: boolean = false;
  #start = 0;
  #frame = 0;
  readonly #draw: (rest: boolean) => void;

  /** @param draw Draws one frame. `rest` is true for the last one. */
  constructor(draw: (rest: boolean) => void) {
    this.#draw = draw;
  }

  /** The present place of a track. */
  at(track: Track): number {
    return placeOf(track, this.curves);
  }

  /** Send tracks to new ends. They share one clock, so all of them start again together. */
  move(changes: readonly (readonly [track: Track, to: number])[]): void {
    const now = performance.now();
    const curves = this.moving ? curvesAt((now - this.#start) / 1000) : REST;
    for (const [track, to] of changes) redirect(track, to, curves);
    this.#start = now;
    this.curves = curvesAt(0);
    this.moving = true;
    if (prefersStillness()) return this.finish();
    this.#draw(false);
    this.#frame ||= requestAnimationFrame(this.#step);
  }

  /** Stop without another frame, because the chart is gone. */
  stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  /** Go to the end at once. */
  finish(): void {
    this.stop();
    this.curves = REST;
    this.moving = false;
    this.#draw(true);
  }

  #step = (now: number): void => {
    const time = Math.max(0, now - this.#start) / 1000;
    if (time > SETTLED) return this.finish();
    this.curves = curvesAt(time);
    this.#draw(false);
    this.#frame = requestAnimationFrame(this.#step);
  };
}
