/**
 * The full application under a rising load. A line shows the most requests per second while p99
 * stays within the time on the axis, and every line ends at its name.
 */
import { count, highestLoad, LIMIT_MS, type Stack } from '../../data/benchmarks.ts';
import {
  baseline,
  type Chart,
  dot,
  type Frame,
  layers,
  path,
  type Place,
  polyline,
  rows,
  shortName,
  sideOf,
  text,
} from './drawing.ts';

const MOST = 6800;

/** The highest load for each limit up to 100 ms. */
function riseOf({ load }: Stack): Place[] {
  const rise: Place[] = [[0, 0]];
  let most = 0;
  const within = load.filter(([, p99]) => p99 <= LIMIT_MS).sort(([, a], [, b]) => a - b);
  for (const [rate, p99] of within) {
    if (rate <= most) continue;
    most = rate;
    rise.push([p99, rate]);
  }
  return [...rise, [LIMIT_MS, most]];
}

interface Name {
  readonly stack: Stack;
  /** Where the line ends. */
  readonly from: number;
  /** Where the name stands. */
  to: number;
}

/** The names are a list in the order of the lines, and no two of them touch. */
function placeNames(names: Name[], gap: number, top: number, bottom: number): Name[] {
  names.sort((a, b) => b.from - a.from);
  let last = bottom + gap;
  for (const name of names) last = name.to = Math.min(name.from, last - gap);
  let above = top - gap;
  for (const name of names.toReversed()) above = name.to = Math.max(name.to, above + gap);
  return names;
}

export const load: Chart = (data, { width, small }, { rival }) => {
  const bottom = (small ? 430 : 490) - 34;
  const frame: Frame = { left: 52, right: width - (small ? 140 : 196), top: 44, bottom };
  const { left, right, top } = frame;
  const x = (ms: number) => left + (right - left) * ms / LIMIT_MS;
  const y = (rate: number) => top + (bottom - top) * (1 - rate / MOST);

  const lines = layers(data.stacks, rival).map((stack) => {
    const side = sideOf(stack.name, rival);
    const places = riseOf(stack).map(([ms, rate]): Place => [x(ms), y(rate)]);
    const [cx, cy] = places.at(-2)!;
    return [
      path(`line-${side}`, polyline(places)),
      side === 'other' ? '' : dot(cx, cy, 7.5, `ring fill-${side}`),
    ];
  });
  // A fine line leads to a name that had to move.
  const names = placeNames(
    data.stacks.map((stack) => ({ stack, from: y(highestLoad(stack)), to: 0 })),
    small ? 20 : 22,
    top,
    bottom - 4,
  ).map(({ stack, from, to }) => {
    const side = sideOf(stack.name, rival);
    const name = side === 'other' ? 'name' : 'name strong';
    const [start, end] = [right + (small ? 21 : 28), right + (small ? 16 : 22)];
    return path(`line-${side} lead`, polyline([[right, from], [end, to]])) +
      text(start, to + 5, small ? shortName(stack.name) : stack.name, name) +
      text(width, to + 5, count(highestLoad(stack)), name, 'end');
  });
  const list = [...data.stacks]
    .sort((a, b) => highestLoad(b) - highestLoad(a))
    .map((stack) => `${stack.name} takes ${count(highestLoad(stack))}`);
  return {
    height: bottom + 34,
    label: `The highest load while p99 stays within a limit. Within ${LIMIT_MS} ms, ` +
      `${list.join(', ')} requests per second.`,
    body: text(0, 14, 'Requests per second') +
      text(width, 14, small ? 'at 100 ms' : 'at a p99 of 100 ms', '', 'end') +
      rows(frame, [2000, 4000, 6000], y) +
      [0, 25, 50, 75, 100].map((ms) =>
        text(x(ms), bottom + 26, ms === 100 ? '100 ms' : `${ms}`, '', ms ? 'middle' : 'start')
      ).join('') +
      baseline(frame) + lines.map(([line]) => line).join('') +
      lines.map(([, mark]) => mark).join('') + names.join(''),
  };
};
