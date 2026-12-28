/** What every figure needs to move: when it starts, how it runs, and when it must not. */
import type { Bead } from './shapes.ts';

/** A media query. The server renders some parts of the page too, and there it never matches. */
function media(query: string): { readonly matches: boolean } {
  return globalThis.matchMedia?.(query) ?? { matches: false };
}

/** The reader asked for less motion, so a figure goes to its end at once. */
export const calm: { readonly matches: boolean } = media('(prefers-reduced-motion: reduce)');

const NARROW = '(max-width: 899px)';

/** One column. The code and its results stand below each other. */
export const narrow: { readonly matches: boolean } = media(NARROW);

/** Run when the page gets one column, or gets out of it. */
export function whenNarrowChanges(run: () => void): void {
  matchMedia(NARROW).addEventListener('change', run);
}

/** Run once, when a share of the element is on the screen. A tall element needs less of it. */
export function whenSeen(element: Element, run: () => void, share = .3): void {
  const height = Math.max(1, element.getBoundingClientRect().height);
  const observer = new IntersectionObserver((entries) => {
    if (!hasArrived(entries)) return;
    observer.disconnect();
    run();
  }, { threshold: Math.min(share, innerHeight * .4 / height) });
  observer.observe(element);
}

/** Run once, shortly before the element comes onto the screen. */
export function whenNear(element: Element, run: () => void): void {
  const observer = new IntersectionObserver((entries) => {
    if (!hasArrived(entries)) return;
    observer.disconnect();
    run();
  }, { rootMargin: '900px 0px' });
  observer.observe(element);
}

/**
 * A busy browser tells in one call that an element was not on the screen and that it is now. So
 * the first entry alone does not count.
 */
function hasArrived(entries: readonly IntersectionObserverEntry[]): boolean {
  return entries.some(({ isIntersecting }) => isIntersecting);
}

export type Pause = (ms: number) => Promise<void>;

/** Plays steps one after the other. The next play ends the one before at its next pause. */
export function player(): (steps: (pause: Pause) => Promise<void>) => void {
  let current = 0;
  return (steps) => {
    const id = ++current;
    void steps((ms) =>
      new Promise((resolve) => {
        setTimeout(() => id === current && resolve(), ms);
      })
    );
  };
}

export function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

/** A step without a corner between 0 and 1. */
export function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export function clamp(value: number, low = 0, high = 1): number {
  return Math.min(high, Math.max(low, value));
}

export interface Glide {
  /** Go to a place, or stand there at once. */
  to(place: number, now?: boolean): void;
}

/**
 * Something that runs along a strand. Its front goes first and the rest follows, so a body gets
 * long on its way. `draw` gets the place of both and the speed of the front.
 */
export function glide(
  draw: (front: number, end: number, speed: number) => void,
  stiffness = 12,
): Glide {
  const slow = stiffness * .62;
  let goal = 0;
  let front: number | undefined;
  let end = 0;
  let speed = 0;
  let endSpeed = 0;
  let frame = 0;
  let last = 0;

  function step(time: number): void {
    let left = Math.min(.034, (time - last) / 1000);
    last = time;
    let x = front ?? goal;
    for (; left > 0; left -= .008) {
      const dt = Math.min(left, .008);
      speed += ((goal - x) * stiffness ** 2 - speed * 1.72 * stiffness) * dt;
      x += speed * dt;
      endSpeed += ((goal - end) * slow ** 2 - endSpeed * 2 * slow) * dt;
      end += endSpeed * dt;
    }
    const done = Math.abs(goal - x) < .2 && Math.abs(speed) < 4 && Math.abs(goal - end) < .3 &&
      Math.abs(endSpeed) < 4;
    if (done) {
      x = end = goal;
      speed = endSpeed = 0;
    }
    front = x;
    frame = done ? 0 : requestAnimationFrame(step);
    draw(x, end, speed);
  }

  return {
    to(place, now = false) {
      goal = place;
      if (now || front === undefined || calm.matches) {
        cancelAnimationFrame(frame);
        frame = speed = endSpeed = 0;
        front = end = place;
        draw(place, place, 0);
      } else if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    },
  };
}

/** A drop with its front and its end. The longer its tail is, the smaller is the front. */
export function dropBetween(front: number, end: number, r: number): Bead[] {
  const length = Math.abs(front - end);
  const head: Bead = { x: front, r: r * (1 - .16 * Math.min(1, length / 90)), foot: r * 1.9 };
  if (length <= 1) return [head];
  const thin = Math.min(1, length / 24) * Math.min(1, 90 / length);
  return [head, { x: front, tail: end, r: r * .56 * thin }];
}

/** Create an SVG element inside `parent`. */
export function svg<Name extends keyof SVGElementTagNameMap>(
  name: Name,
  parent: Element,
  attributes: Readonly<Record<string, string | number>> = {},
): SVGElementTagNameMap[Name] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, `${value}`);
  parent.append(element);
  return element;
}

/** The element with this id. The page and its scripts are built together, so it is there. */
export function byId<Kind extends HTMLElement = HTMLElement>(id: string): Kind {
  const element = document.querySelector<Kind>(`#${id}`);
  if (!element) throw new Error(`The page has no element "${id}".`);
  return element;
}
