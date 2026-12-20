import { readNumber } from '../domain/rows.ts';
import { rangeOf } from './figure-rows.ts';

/** A link as the app has it. */
interface Link {
  readonly from: string;
  readonly to: string;
  readonly value: unknown;
}

/** A name with a place in the drawing. Every number is a part of its width or its height. */
export interface FlowNode {
  readonly name: string;
  /** The level from the start, which is 0. */
  readonly level: number;
  readonly y: number;
  readonly height: number;
  /** The larger one of the sums that come in and go out, or null when it overflows. */
  readonly sum: number | null;
}

/** A link with a place in the drawing. */
export interface FlowBand {
  /** The place of the link in the data. */
  readonly link: number;
  readonly from: FlowNode;
  readonly to: FlowNode;
  /** Where the band starts and ends, from the top. */
  readonly y0: number;
  readonly y1: number;
  readonly height: number;
}

/** The places of all names and links. */
export interface FlowPlaces {
  readonly nodes: readonly FlowNode[];
  readonly bands: readonly FlowBand[];
  readonly levels: number;
  /** The height of the drawing in rem. Each name has room for two lines of text. */
  readonly tall: number;
  /** Links without a number above zero. */
  readonly empty: number;
  /** Links that lead back to a name before them. */
  readonly back: number;
}

/** The height of a drawing, of the text of a name, and of the space below it, in rem. */
const HEIGHT = 16;
const TEXT = 2.25;
const SPACE = 0.75;

/** Find a place for each link. One that would close a circle has none. */
export function flowPlaces(links: readonly Link[]): FlowPlaces {
  const next = new Map<string, string[]>();
  const leads = (from: string, to: string): boolean => {
    const seen = new Set([from]);
    for (const name of seen) {
      if (name === to) return true;
      for (const other of next.get(name) ?? []) seen.add(other);
    }
    return false;
  };
  const used: { link: number; from: string; to: string; value: number; size: number }[] = [];
  let [empty, back] = [0, 0];
  links.forEach(({ from, to, value: raw }, link) => {
    const value = readNumber(raw);
    if (value === null || value <= 0) empty++;
    else if (leads(to, from)) back++;
    else {
      next.set(from, [...next.get(from) ?? [], to]);
      used.push({ link, from, to, value, size: 0 });
    }
  });
  // Parts of the highest value, because a sum of very large ones is no finite number.
  const [, most] = rangeOf(used.map(({ value }) => value));
  for (const link of used) link.size = link.value / most;

  const names = [...new Set(used.flatMap(({ from, to }) => [from, to]))];
  const level = new Map(names.map((name) => [name, 0]));
  const levelOf = (name: string) => level.get(name) ?? 0;
  for (let moved = true; moved;) {
    moved = false;
    for (const { from, to } of used) {
      if (levelOf(to) > levelOf(from)) continue;
      level.set(to, levelOf(from) + 1);
      moved = true;
    }
  }
  const levels = names.reduce((last, name) => Math.max(last, levelOf(name) + 1), 0);
  const groups = Array.from(
    { length: levels },
    (_, i) => names.filter((name) => levelOf(name) === i),
  );
  const sumOf = (name: string, key: 'size' | 'value') => {
    const sum = (side: 'from' | 'to') =>
      used.reduce((all, link) => link[side] === name ? all + link[key] : all, 0);
    return Math.max(sum('from'), sum('to'));
  };
  const size = new Map(names.map((name) => [name, sumOf(name, 'size')]));
  const sizeOf = (name: string) => size.get(name) ?? 0;

  const tall = groups.reduce(
    (high, group) => Math.max(high, group.length * (TEXT + SPACE)),
    HEIGHT,
  );
  const slotOf = (name: string, scale: number) => Math.max(sizeOf(name) * scale, TEXT / tall);
  const room = (scale: number) =>
    groups.every((group) =>
      group.reduce((sum, name) => sum + slotOf(name, scale) + SPACE / tall, 0) <= 1 + SPACE / tall
    );
  // The largest scale with which every level fits, when a small name still has room for its text.
  let [scale, over] = [0, 1];
  for (let i = 0; i < 30; i++) {
    const middle = (scale + over) / 2;
    if (room(middle)) scale = middle;
    else over = middle;
  }

  const nodes = new Map<string, FlowNode>();
  for (const [i, group] of groups.entries()) {
    const full = group.reduce((sum, name) => sum + slotOf(name, scale) + SPACE / tall, 0);
    let top = Math.max(0, (1 + SPACE / tall - full) / 2);
    for (const name of group) {
      const [slot, height] = [slotOf(name, scale), sizeOf(name) * scale];
      const total = sumOf(name, 'value');
      nodes.set(name, {
        name,
        level: i,
        y: top + (slot - height) / 2,
        height,
        sum: Number.isFinite(total) ? total : null,
      });
      top += slot + SPACE / tall;
    }
  }
  const nodeOf = (name: string) => nodes.get(name)!;
  /** Where each band touches a name. The one to the highest name is the first. */
  const touch = (side: 'from' | 'to', other: 'from' | 'to') => {
    const ends = new Map<string, number>();
    const places = new Map<number, number>();
    for (const link of [...used].sort((a, b) => nodeOf(a[other]).y - nodeOf(b[other]).y)) {
      const start = ends.get(link[side]) ?? nodeOf(link[side]).y;
      places.set(link.link, start);
      ends.set(link[side], start + link.size * scale);
    }
    return places;
  };
  const [starts, finishes] = [touch('from', 'to'), touch('to', 'from')];
  return {
    nodes: [...nodes.values()],
    bands: used.map(({ link, from, to, size: part }) => ({
      link,
      from: nodeOf(from),
      to: nodeOf(to),
      y0: starts.get(link) ?? 0,
      y1: finishes.get(link) ?? 0,
      height: part * scale,
    })),
    levels,
    tall,
    empty,
    back,
  };
}
