/** Each chart by its name. The server draws them once, and the script again for the real width. */
import type { Measurements } from '../../data/benchmarks.ts';
import { cache, pages, script } from './amounts.ts';
import { type Chart, type Drawing, type Picked, SMALL } from './drawing.ts';
import { frames } from './frames.ts';
import { load } from './load.ts';
import { memory } from './memory.ts';
import { percentiles } from './percentiles.ts';
import { radar } from './radar.ts';
import { restart } from './restart.ts';
import { starts } from './starts.ts';
import { typescript } from './typescript.ts';

export type ChartName =
  | 'percentiles'
  | 'radar'
  | 'memory'
  | 'restart'
  | 'load'
  | 'frames'
  | 'typescript-api'
  | 'typescript-app'
  | 'pages'
  | 'script'
  | 'cache'
  | 'starts';

const CHARTS: Readonly<Record<ChartName, Chart>> = {
  percentiles,
  radar,
  memory,
  restart,
  load,
  frames,
  'typescript-api': (data, size) => typescript(data, size, 0),
  'typescript-app': (data, size) => typescript(data, size, 1),
  pages,
  script,
  cache,
  starts,
};

/** Draw a chart that is `width` pixels wide. */
export function drawChart(
  name: ChartName,
  width: number,
  data: Measurements,
  picked: Picked,
): Drawing {
  return CHARTS[name](data, { width, small: width < SMALL }, picked);
}
