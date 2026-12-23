/**
 * The parts of the charts. A chart is a function from the measurements and its width to the source
 * of an SVG. It knows nothing about the page, so a test can check it.
 */
import { count, type Measurements, type Stack, US } from '../../data/benchmarks.ts';

export interface Size {
  readonly width: number;
  /** The chart has the width of a phone. */
  readonly small: boolean;
}

/** What the reader has chosen. */
export interface Picked {
  readonly rival: string;
  /** Index in `PERCENTILES`. */
  readonly percentile: number;
}

export interface Drawing {
  readonly height: number;
  readonly body: string;
  /** The chart in one sentence for a reader who can't see it. */
  readonly label: string;
}

export type Chart = (data: Measurements, size: Size, picked: Picked) => Drawing;

/** The edges of the area that has the data. */
export interface Frame {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export type Place = readonly [x: number, y: number];
export type Anchor = 'start' | 'middle' | 'end';

/** The width of a chart below which it uses short names and fewer pixels. */
export const SMALL = 520;

export const fixed = (value: number): number => +value.toFixed(1);
/** A hairline is sharp when it lies in the middle of a pixel. */
export const sharp = (value: number): number => Math.round(value) + .5;

export function text(
  x: number,
  y: number,
  content: string,
  name = '',
  at: Anchor = 'start',
): string {
  return `<text x="${fixed(x)}" y="${
    fixed(y)
  }" class="${name}" text-anchor="${at}">${content}</text>`;
}

export function path(name: string, d: string, more = ''): string {
  return `<path class="${name}" d="${d}" ${more}/>`;
}

export function polyline(places: readonly Place[]): string {
  return 'M' + places.map((place) => place.map(fixed).join(' ')).join('L');
}

export function dot(x: number, y: number, r: number, name: string): string {
  return `<circle class="${name}" cx="${fixed(x)}" cy="${fixed(y)}" r="${r}"/>`;
}

/** Lines at round values, with the value in front of each. */
export function rows(
  { left, right }: Frame,
  values: readonly number[],
  y: (value: number) => number,
  label: (value: number) => string = count,
): string {
  return values.map((value) =>
    path('grid', `M${left} ${sharp(y(value))}H${right}`) +
    text(left - 10, y(value) + 4.5, label(value), '', 'end')
  ).join('');
}

/** The line at zero. */
export function baseline({ left, right, bottom }: Frame): string {
  return path('axis', `M${left} ${sharp(bottom)}H${right}`);
}

/** Whose colour a line or a point has. */
export function sideOf(name: string, rival: string): 'us' | 'rival' | 'other' {
  return name === US ? 'us' : name === rival ? 'rival' : 'other';
}

/** The stacks in the order in which they are drawn: NetScript lies on top, then the rival. */
export function layers(stacks: readonly Stack[], rival: string): Stack[] {
  const layer = { other: 0, rival: 1, us: 2 };
  return [...stacks].sort((a, b) => layer[sideOf(a.name, rival)] - layer[sideOf(b.name, rival)]);
}

/** A name without the words that a phone has no room for. */
export function shortName(name: string): string {
  return name.replace(/^Laravel | (Core|REST|Boot|\+ .*)$/g, '');
}

/** `Spring Boot` becomes `Spring`. */
export function firstWord(name: string): string {
  return name.replace(/ .*/, '');
}

export interface Amount {
  readonly value: string;
  readonly name: string;
  /** Class of the fill. */
  readonly fill: string;
  /** Class of the words on it. */
  readonly ink: string;
  /** Size of the number compared with the body. */
  readonly scale?: number;
}

/** A body with its number and its name. Its area is the value. */
export function body(
  { x, y, r }: { readonly x: number; readonly y: number; readonly r: number },
  { value, name, fill, ink, scale = 1 }: Amount,
): string {
  const middle = y + r * .06;
  const words = (y: number, kind: string, size: number, content: string) =>
    `<text x="${fixed(x)}" y="${fixed(y)}" class="${kind} ${ink}" text-anchor="middle" ` +
    `style="font-size:${fixed(size)}px">${content}</text>`;
  const nameSize = Math.max(12, Math.min(15, r * 3.5 / name.length));
  return `<circle class="${fill}" cx="${fixed(x)}" cy="${fixed(y)}" r="${r}"/>` +
    words(middle, 'value', r * .42 * scale, value) +
    words(middle + Math.max(18, r * .23), 'name', nameSize, name);
}
