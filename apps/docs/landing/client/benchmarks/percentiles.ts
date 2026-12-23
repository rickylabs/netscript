/** Response times: one line for each stack, on a log scale. */
import { findStack, PERCENTILES, US } from '../../data/benchmarks.ts';
import {
  type Chart,
  firstWord,
  type Frame,
  layers,
  path,
  polyline,
  rows,
  sideOf,
  type Size,
  text,
} from './drawing.ts';

const [LOW, HIGH] = [3, 520];

function frameOf({ width, small }: Size): Frame {
  return { left: 56, right: width - (small ? 74 : 116), top: 10, bottom: (small ? 340 : 400) - 34 };
}

const columnsOf = ({ left, right }: Frame) =>
  PERCENTILES.map((_, index) => left + (right - left) * index / (PERCENTILES.length - 1));

/** The percentile under the pointer. */
export function percentileAt(x: number, size: Size): number {
  const far = columnsOf(frameOf(size)).map((column) => Math.abs(column - x));
  return far.indexOf(Math.min(...far));
}

export const percentiles: Chart = (data, size, { rival, percentile }) => {
  const frame = frameOf(size);
  const { right, top, bottom } = frame;
  const columns = columnsOf(frame);
  const y = (ms: number) => top + (bottom - top) * (1 - Math.log(ms / LOW) / Math.log(HIGH / LOW));
  const [us, other] = [findStack(data, US), findStack(data, rival)];

  const lines = layers(data.stacks, rival).map(({ name, times }) =>
    path(`line-${sideOf(name, rival)}`, polyline(times.map((ms, at) => [columns[at], y(ms)])))
  );
  const marks = [other, us].map(({ name, times }) => {
    const [x, at] = [columns[percentile].toFixed(1), y(times[percentile]).toFixed(1)];
    return `<circle class="ring fill-${sideOf(name, rival)}" cx="${+x}" cy="${+at}" r="7"/>` +
      text(right + 12, y(times.at(-1)!) + 5, size.small ? firstWord(name) : name, 'name strong');
  });
  return {
    height: bottom + 34,
    label: `Response times of ${data.stacks.length} stacks from p50 to max. ${US} is the lowest ` +
      `line: ${us.times.join(', ')} ms. ${rival}: ${other.times.join(', ')} ms.`,
    body: rows(frame, [5, 10, 50, 100, 500], y, (ms) => ms === 500 ? '500 ms' : `${ms}`) +
      PERCENTILES.map((name, index) =>
        text(columns[index], bottom + 28, name, index === percentile ? 'strong' : '', 'middle')
      ).join('') +
      path('axis', `M${+columns[percentile].toFixed(1)} ${top}V${bottom + 6}`) +
      lines.join('') + marks.join(''),
  };
};
