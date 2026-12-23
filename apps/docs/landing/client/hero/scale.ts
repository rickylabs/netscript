/**
 * The scale under the system: a strand with a body for each stage. The drop goes to the stage
 * first, and the system follows. It can be pressed, drawn along the line, and moved with the keys.
 */
import { clamp, dropBetween, glide } from '../motion.ts';
import { footOf, strand } from '../shapes.ts';

const RADIUS = 11;
const HALF = 1.5;
const STEPS = 3;

export interface ScaleEvents {
  /** The visitor chose a stage, or the drop came to rest at the nearest one. */
  choose(stage: number, press: boolean): void;
  /** The visitor holds the drop. `stage` is anything between two stages. */
  drag(stage: number): void;
}

export interface Scale {
  /** The drop is in the hand of the visitor. */
  readonly isHeld: boolean;
  to(stage: number): void;
  mark(stage: number): void;
}

export function scale(bar: HTMLElement, { choose, drag }: ScaleEvents): Scale {
  const [track, trail] = bar.querySelectorAll('path');
  const core = bar.querySelector('circle')!;
  const stops = [...bar.querySelectorAll('button')];
  let width = 0;
  let current = 0;
  let isHeld = false;
  let grip = 1;

  const placeOf = (stage: number) => RADIUS + stage * (width - 2 * RADIUS) / STEPS;
  const drop = glide((front, end, speed) => {
    grip = speed ? grip + ((isHeld ? 1.1 : 1) - grip) * .2 : 1;
    const r = RADIUS * grip;
    const stages = stops.map((_, stage) => ({ x: placeOf(stage), r: 4.5, foot: 6 }));
    const reached = stages.filter(({ x }) => x <= Math.max(front, end) + .5);
    const last = Math.max(end, front + footOf(r, HALF, r * 1.9));
    const line = (beads: typeof stages, to: number) =>
      strand(beads, HALF, to, RADIUS, HALF, { whole: true });
    track.setAttribute('d', line(stages, width - HALF));
    trail.setAttribute(
      'd',
      strand(
        [...reached, ...dropBetween(front, end, r)],
        HALF,
        Math.min(width - HALF, last),
        RADIUS,
        HALF,
        { whole: true },
      ),
    );
    core.setAttribute('cx', (front - clamp(speed * .008, -4, 4)).toFixed(1));
    core.setAttribute('cy', `${RADIUS}`);
  }, 11);

  new ResizeObserver(() => {
    width = bar.clientWidth;
    if (width) drop.to(placeOf(current), true);
  }).observe(bar);

  let moved = false;
  bar.addEventListener('click', (event) => {
    const stop = (event.target as Element).closest('button');
    // A click with the keys has no count, and it never ends a drag.
    if (stop && !(moved && event.detail > 0)) choose(stops.indexOf(stop), true);
  });
  bar.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const stop = stops[stops.indexOf(event.target as HTMLButtonElement) + step];
    if (!stop) return;
    stop.focus();
    choose(stops.indexOf(stop), false);
  });
  bar.addEventListener('pointerdown', ({ clientX }) => {
    const { left, width } = bar.getBoundingClientRect();
    const listening = new AbortController();
    const { signal } = listening;
    moved = false;
    bar.addEventListener('pointermove', (event) => {
      if (!moved) {
        if (Math.abs(event.clientX - clientX) < 6) return;
        moved = isHeld = true;
        bar.setPointerCapture(event.pointerId);
      }
      const share = (event.clientX - left - RADIUS) / (width - 2 * RADIUS);
      drag(clamp(share * STEPS, 0, STEPS));
    }, { signal });
    const release = () => {
      listening.abort();
      isHeld = false;
      if (moved) choose(Math.round(current), false);
    };
    bar.addEventListener('pointerup', release, { signal });
    bar.addEventListener('pointercancel', release, { signal });
  });

  return {
    get isHeld() {
      return isHeld;
    },
    to(stage) {
      current = stage;
      if (width) drop.to(placeOf(stage));
    },
    mark(stage) {
      for (const [index, stop] of stops.entries()) stop.ariaPressed = `${index === stage}`;
    },
  };
}
