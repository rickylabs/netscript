/** The TypeScript stacks on 1, 2 and 4 CPUs. The filled band is the lead over the next stack. */
import { count, CPUS, type Measurements, US } from '../../data/benchmarks.ts';
import {
  baseline,
  type Drawing,
  firstWord,
  type Frame,
  path,
  type Place,
  polyline,
  rows,
  sharp,
  type Size,
  text,
} from './drawing.ts';

const SETTINGS = [
  { name: 'API only', most: 16_500, values: [5000, 10_000, 15_000] },
  { name: 'full application', most: 6500, values: [2000, 4000, 6000] },
];
/** A shorter lead has its factor above it. */
const TIGHT = 60;

/** `setting` is 0 for the API and 1 for the full application. */
export function typescript(
  { typescript }: Measurements,
  { width, small }: Size,
  setting: number,
): Drawing {
  const { name, most, values } = SETTINGS[setting];
  const ranks = typescript[setting];
  const frame: Frame = {
    left: 52,
    right: width - (small ? 86 : 132),
    top: 16,
    bottom: (small ? 320 : 400) - 34,
  };
  const { left, right, top, bottom } = frame;
  const first = left + (small ? 60 : 78);
  const x = (index: number) => first + (right - first) * index / (CPUS.length - 1);
  const y = (rate: number) => top + (bottom - top) * (1 - rate / most);
  const placesOf = (rank: number) =>
    ranks.map((rates, index): Place => [x(index), y(rates[rank].rate)]);

  // A stack that ran on one CPU only is a point.
  const everywhere = ranks.at(-1)!;
  const points = ranks[0].filter((stack) => everywhere.every(({ name }) => name !== stack.name));
  const lines = everywhere.toReversed().map((stack) =>
    path(
      stack.name === US ? 'line-us' : 'line-other',
      polyline(ranks.map((rates, index) => [
        x(index),
        y(rates.find(({ name }) => name === stack.name)!.rate),
      ])),
    )
  );
  const leads = ranks.map(([us, next], index) => {
    const [from, to] = [y(us.rate), y(next.rate)];
    const at = sharp(x(index));
    const factor = `${(us.rate / next.rate).toFixed(1)}×`;
    const isLast = index === CPUS.length - 1;
    return path('gap', `M${at} ${+(from + 7).toFixed(1)}V${+(to - 2).toFixed(1)}`) +
      (to - from < TIGHT ? text(at + 4, from - 13, factor, 'factor', 'end') : text(
        at + (isLast ? -10 : 9),
        (from + to) / 2 + 6,
        factor,
        'factor',
        isLast ? 'end' : 'start',
      ));
  });
  let last = Infinity;
  const names = everywhere.toReversed().map(({ name, rate }) => {
    last = Math.min(y(rate) + 5, last - 21);
    return text(
      right + 13,
      last,
      small ? firstWord(name) : name,
      name === US ? 'name strong' : 'name',
    );
  });
  const unit = (cpus: number) => cpus === 1 ? '1 vCPU' : `${cpus} vCPUs`;
  return {
    height: bottom + 34,
    label: `Requests per second of the TypeScript stacks on 1, 2 and 4 vCPUs, ${name}. ` +
      ranks.map((rates, index) =>
        `${unit(CPUS[index])}: ${
          rates.map(({ name, rate }) => `${name} ${count(rate)}`).join(', ')
        }`
      ).join('. '),
    body: rows(frame, values, y) + baseline(frame) +
      CPUS.map((cpus, index) => text(x(index), bottom + 26, unit(cpus), '', 'middle')).join('') +
      path(
        'fill-us',
        polyline([...placesOf(0), ...placesOf(1).reverse()]) + 'Z',
        'style="opacity:.14"',
      ) +
      points.map(({ name, rate }) =>
        `<circle class="ring fill-other" cx="${+x(0).toFixed(1)}" cy="${+y(rate).toFixed(
          1,
        )}" r="5.5"/>` +
        text(x(0) - 13, y(rate) + 5, firstWord(name), '', 'end')
      ).join('') + lines.join('') + leads.join('') + names.join(''),
  };
}
