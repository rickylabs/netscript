/** Requests, response times and memory in one shape. Its outer line is the best of all stacks. */
import {
  count,
  findStack,
  type Measurements,
  PERCENTILES,
  type Stack,
  US,
} from '../../data/benchmarks.ts';
import { type Anchor, type Chart, path, type Place, polyline, text } from './drawing.ts';

interface Axis {
  readonly name: string;
  /** From 0 to 1, which is the best stack. */
  share(stack: Stack): number;
  value(stack: Stack): string;
}

function axesOf({ stacks }: Measurements): Axis[] {
  const least = (read: (stack: Stack) => number) => Math.min(...stacks.map(read));
  const [fastest] = stacks;
  return [
    {
      name: 'Requests',
      share: ({ rate }) => rate / fastest.rate,
      value: ({ rate }) => count(rate),
    },
    ...['p50', 'p90', 'p99', 'p99.9'].map((name): Axis => {
      const at = PERCENTILES.findIndex((percentile) => percentile === name);
      const best = least(({ times }) => times[at]);
      return {
        name,
        share: ({ times }) => best / times[at],
        value: ({ times }) => `${times[at]} ms`,
      };
    }),
    {
      name: 'Memory',
      share: ({ memory }) => least((stack) => stack.memory) / memory,
      value: ({ memory }) => `${memory} MiB`,
    },
  ];
}

/** On which axes NetScript is ahead of the other stack, in words. */
function describe(axes: readonly Axis[], us: Stack, rival: Stack): string {
  const behind = axes.filter((axis) => axis.share(us) <= axis.share(rival)).map(({ name }) => name);
  const except = behind.length > 0
    ? ` except ${new Intl.ListFormat('en').format(behind).toLowerCase()}`
    : '';
  return `${us.name} is ahead of ${rival.name} on every axis${except}.`;
}

export const radar: Chart = (data, { width, small }, { rival }) => {
  const height = small ? 350 : 420;
  const [cx, cy] = [width / 2, height / 2];
  const size = Math.min(height / 2 - 46, width / 2 - 78);
  const axes = axesOf(data);
  const place = (index: number, share: number): Place => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / axes.length;
    return [cx + Math.cos(angle) * share * size, cy + Math.sin(angle) * share * size];
  };
  const shape = (share: (axis: Axis) => number) =>
    polyline(axes.map((axis, index) => place(index, share(axis)))) + 'Z';
  const area = (name: string, side: string, opacity: number) => {
    const stack = findStack(data, name);
    const d = shape((axis) => axis.share(stack));
    return path(`fill-${side}`, d, `style="opacity:${opacity}"`) + path(`line-${side}`, d);
  };

  const us = findStack(data, US);
  const names = axes.map((axis, index) => {
    const [x, y] = place(index, 1);
    const side: Anchor = Math.abs(x - cx) < 2 ? 'middle' : x > cx ? 'start' : 'end';
    const left = x + { start: 12, middle: 0, end: -12 }[side];
    // The name at the top stands above the shape, and the one at the bottom below it.
    const top = y + (index === 0 ? -30 : index === axes.length / 2 ? 22 : -3);
    return text(left, top, axis.name, 'name', side) +
      text(left, top + 19, axis.value(us), 'name strong', side);
  });
  return {
    height,
    label: 'Radar of requests, response times and memory. ' +
      describe(axes, us, findStack(data, rival)),
    body: [1, .75, .5, .25].map((share) => path(share === 1 ? 'axis' : 'grid', shape(() => share)))
      .join('') +
      axes.map((_, index) => path('grid', polyline([[cx, cy], place(index, 1)]))).join('') +
      area(US, 'us', .14) + area(rival, 'rival', .12) + names.join(''),
  };
};
