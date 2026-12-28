/** The forms of a component as bodies on a strand. The large one is the current form. */
import { dropBetween, glide } from '../motion.ts';
import { strand } from '../shapes.ts';

const RADIUS = 5.5;
const SMALL = 2.4;
const HALF = .9;
const STEP = 12;

/** Draws the scale. Returns how to move to another form. */
export function formScale(svg: SVGSVGElement, count: number): (index: number) => void {
  const path = svg.querySelector('path')!;
  const width = (count - 1) * STEP + 2 * RADIUS;
  svg.setAttribute('viewBox', `0 0 ${width} ${2 * RADIUS}`);
  svg.style.width = `${width}px`;
  const placeOf = (index: number) => RADIUS + index * STEP;
  const stops = Array.from({ length: count }, (_, index) => ({
    x: placeOf(index),
    r: SMALL,
    foot: 2.5,
  }));
  const drop = glide((front, end) => {
    const beads = [...stops, ...dropBetween(front, end, RADIUS)];
    path.setAttribute(
      'd',
      strand(beads, HALF, width - HALF, RADIUS, HALF, { whole: true, melt: 2 }),
    );
  }, 13);
  drop.to(placeOf(0), true);
  return (index) => drop.to(placeOf(index));
}
