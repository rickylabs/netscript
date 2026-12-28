/** Requests per second after a restart, one step for every 15 seconds. */
import { count, findStack, isLongRun, US } from '../../data/benchmarks.ts';
import {
  baseline,
  type Chart,
  type Frame,
  path,
  type Place,
  polyline,
  rows,
  shortName,
  text,
} from './drawing.ts';

const STEP_S = 15;

export const restart: Chart = (data, { width, small }, { rival }) => {
  const [us, other] = [findStack(data, US), findStack(data, rival)];
  const long = isLongRun(other);
  const frame: Frame = {
    left: 48,
    right: width - (long ? 0 : small ? 84 : 112),
    top: 14,
    bottom: (small ? 320 : 400) - 34,
  };
  const { left, right, top, bottom } = frame;
  const end = long ? 300 : 60;
  const most = Math.max(5200, ...other.warm) * 1.02;
  const step = most > 6000 ? 2000 : 1000;
  const x = (second: number) => left + (right - left) * second / end;
  const y = (rate: number) => top + (bottom - top) * (1 - rate / most);
  const stepsOf = (rates: readonly number[]) =>
    rates.flatMap((rate, index): Place[] => [
      [x(index * STEP_S), y(rate)],
      [x((index + 1) * STEP_S), y(rate)],
    ]);

  const every = long ? 60 : STEP_S;
  const seconds = Array.from({ length: end / every + 1 }, (_, index) => index * every);
  const rates = Array.from({ length: Math.floor(most / step) }, (_, index) => (index + 1) * step);
  const area = [[left, bottom], ...stepsOf(us.warm), [x(60), bottom]] as const;
  const names = long
    ? text(x(60) + 10, y(us.warm.at(-1)!) + 5, US, 'name strong') +
      text(x(60) + 10, y(us.warm.at(-1)!) + 24, 'run ends at 60 s', 'name') +
      text(right, y(3000) + 26, rival, 'name strong', 'end')
    : text(right + 11, y(us.warm.at(-1)!) + 5, US, 'name strong') +
      text(right + 11, y(other.warm.at(-1)!) + 5, small ? shortName(rival) : rival, 'name strong');
  return {
    height: bottom + 34,
    label: `Requests per second after a restart. ${US} starts at ${count(us.warm[0])}, ` +
      `${rival} at ${count(other.warm[0])}.`,
    body: rows(frame, rates, y) +
      seconds.map((second) =>
        text(
          x(second),
          bottom + 26,
          second ? `${second} s` : '0',
          '',
          second === 0 ? 'start' : second === 300 ? 'end' : 'middle',
        )
      ).join('') +
      path('fill-us', polyline(area) + 'Z', 'style="opacity:.22"') +
      path('line-us', polyline(stepsOf(us.warm))) +
      path('line-rival', polyline(stepsOf(other.warm))) + baseline(frame) + names,
  };
};
