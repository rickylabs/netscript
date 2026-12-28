/** Every cold start is one dot. Starts of nearly the same length stand on each other. */
import { median } from '../../data/benchmarks.ts';
import { type Chart, dot, path, sharp, text } from './drawing.ts';

const HEIGHT = 300;
const BOTTOM = HEIGHT - 32;
const R = 5;
const LONGEST_MS = 150;
const NAMES = ['API', 'Full application'];

export const starts: Chart = ({ starts }, { width }) => {
  const x = (ms: number) => (width - 8) * ms / LONGEST_MS;
  const lanes = starts.map((times, lane) => {
    const y = Math.round(BOTTOM * (lane + 1) / starts.length) - .5;
    const stacks = new Map<number, number>();
    const dots = times.map((ms) => {
      const column = Math.round(x(ms) / (R * 2));
      const below = stacks.get(column) ?? 0;
      stacks.set(column, below + 1);
      return dot(column * R * 2, y - 2 - (below + .5) * R * 2, R - .4, 'fill-us');
    });
    return path('axis', `M0 ${y}H${width}`) +
      text(0, y - 34, `${median(times)} ms`, 'name strong') +
      text(0, y - 14, NAMES[lane], 'name') + dots.join('');
  });
  return {
    height: HEIGHT,
    label: 'Cold starts. ' +
      starts.map((times, lane) =>
        `${NAMES[lane]}: median ${median(times)} ms, from ${times[0]} to ${times.at(-1)} ms.`
      ).join(' '),
    body: [0, 50, 100, 150].map((ms) =>
      path('grid', `M${sharp(x(ms))} 0V${BOTTOM}`) +
      text(
        x(ms),
        HEIGHT - 8,
        ms ? `${ms} ms` : '0',
        '',
        ms === LONGEST_MS ? 'end' : ms ? 'middle' : 'start',
      )
    ).join('') + lanes.join(''),
  };
};
