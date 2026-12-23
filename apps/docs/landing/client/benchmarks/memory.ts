/** Requests against memory. A name takes the first free place around its point. */
import { findStack, US } from '../../data/benchmarks.ts';
import {
  type Anchor,
  type Chart,
  dot,
  type Frame,
  layers,
  path,
  rows,
  sharp,
  shortName,
  sideOf,
  text,
} from './drawing.ts';

const MEMORY = [32, 960];
const RATE = [240, 21_000];

type Box = readonly [left: number, top: number, right: number, bottom: number];

/** Where a value is between two others, on a log scale. */
const between = (value: number, [low, high]: readonly number[]) =>
  Math.log(value / low) / Math.log(high / low);

export const memory: Chart = (data, { width, small }, { rival }) => {
  const frame: Frame = { left: 50, right: width, top: 14, bottom: (small ? 340 : 400) - 34 };
  const { left, top, bottom } = frame;
  const x = (mib: number) => left + (width - left - 12) * between(mib, MEMORY);
  const y = (rate: number) => top + (bottom - top) * (1 - between(rate, RATE));
  const us = findStack(data, US);

  const taken: Box[] = data.stacks.map(({ memory, rate }) => {
    const [cx, cy] = [x(memory), y(rate)];
    return [cx - 8, cy - 8, cx + 8, cy + 8];
  });
  const isFree = (box: Box) =>
    box[0] > left && box[2] < width + 4 &&
    !taken.some((other) =>
      box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]
    );
  const drawn = layers(data.stacks, rival);
  // The two stacks of the comparison choose first. A phone has no room for all the others.
  const named = small
    ? [
      us,
      findStack(data, rival),
      ...data.stacks.filter(({ name }) => name !== US && name !== rival),
    ]
    : drawn.toReversed();
  const names = named.map((stack) => {
    const [cx, cy] = [x(stack.memory), y(stack.rate)];
    const strong = sideOf(stack.name, rival) !== 'other';
    const name = small ? shortName(stack.name) : stack.name;
    const length = name.length * (small ? 8.6 : strong ? 7.9 : 7.3);
    const places: (readonly [x: number, y: number, at: Anchor, left: number])[] = [
      [cx + 13, cy + 5, 'start', cx + 11],
      [cx - 13, cy + 5, 'end', cx - 13 - length],
      [cx, cy - 14, 'middle', cx - length / 2],
      [cx, cy + 24, 'middle', cx - length / 2],
      [cx - 6, cy + 25, 'start', cx - 6],
    ];
    for (const [px, py, at, start] of places) {
      if (!isFree([start, py - 13, start + length, py + 3])) continue;
      taken.push([start, py - 13, start + length, py + 3]);
      return text(px, py, name, strong ? 'name strong' : 'name', at);
    }
    return '';
  });
  const radius = { us: 10, rival: 8, other: 6.5 };
  return {
    height: bottom + 34,
    label: `Requests per second against peak memory for ${data.stacks.length} stacks. ` +
      `${US} has the most requests, with ${us.memory} MiB.`,
    body: rows(frame, [300, 1000, 3000, 10_000], y) +
      [50, 100, 200, 400, 800].map((mib) =>
        path('grid', `M${sharp(x(mib))} ${top}V${bottom}`) +
        text(x(mib), bottom + 26, mib === 800 ? '800 MiB' : `${mib}`, '', 'middle')
      ).join('') +
      drawn.map(({ name, memory, rate }) => {
        const side = sideOf(name, rival);
        return dot(x(memory), y(rate), radius[side], `ring fill-${side}`);
      }).join('') + names.join(''),
  };
};
