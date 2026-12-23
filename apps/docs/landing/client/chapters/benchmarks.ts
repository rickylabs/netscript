/** Benchmarks: one second of requests, and the charts that follow the chosen stack. */
import {
  count,
  describeFactor,
  describeFrames,
  describeLoad,
  describeRace,
  describeRestart,
  findStack,
  FIRST_RIVAL,
  type Measurements,
  P99,
  PERCENTILES,
  US,
} from '../../data/benchmarks.ts';
import { type ChartName, drawChart } from '../benchmarks/charts.ts';
import { type Picked, SMALL } from '../benchmarks/drawing.ts';
import { percentileAt } from '../benchmarks/percentiles.ts';
import { dots, gridFor } from '../benchmarks/race.ts';
import { press } from '../controls.ts';
import { readFile } from '../files.ts';
import { byId, calm, clamp, narrow, whenSeen } from '../motion.ts';
import { textMark } from '../text-mark.ts';

const SECOND_MS = 1000;
/** The page has its frame after a few ms. The drops take this long, so an eye can follow them. */
const FRAMES_MS = 1500;

export async function start(section: HTMLElement): Promise<void> {
  const data = await readFile<Measurements>('benchmarks.json');

  let picked: Picked = { rival: FIRST_RIVAL, percentile: P99 };
  let time: number | undefined;
  const charts = new Map(
    [...section.querySelectorAll<SVGSVGElement>('[data-chart]')].map((svg) => [
      svg.dataset.chart as ChartName,
      connectChart(svg, () => [data, { ...picked, time }]),
    ]),
  );
  const race = startRace(section, data);

  function show(change: Partial<Picked>): void {
    picked = { ...picked, ...change };
    const { rival, percentile } = picked;
    const [us, other] = [findStack(data, US), findStack(data, rival)];
    for (const draw of charts.values()) draw();
    readOut(
      byId('at-percentile'),
      rival,
      [us, other].map(({ times }) => `${times[percentile]} ms`),
    );
    byId('at-percentile').firstElementChild!.textContent = PERCENTILES[percentile];
    readOut(byId('at-rate'), rival, [us, other].map(({ rate }) => count(rate)));
    byId('factor').textContent = describeFactor(data, rival);
    byId('restart').textContent = describeRestart(data, rival);
    byId('load').textContent = describeLoad(data, rival);
    byId('frames').textContent = describeFrames(data, rival);
    race.mark(rival);
    const results = byId<HTMLAnchorElement>('all-results');
    const address = new URL(results.href);
    address.searchParams.set('vs', other.id);
    results.href = address.href;
  }

  connectPicker(section.querySelector<HTMLElement>('.rival')!, (rival) => show({ rival }));
  const lines = section.querySelector<SVGSVGElement>('[data-chart=percentiles]')!;
  const follow = ({ clientX }: PointerEvent) => {
    const { left, width } = lines.getBoundingClientRect();
    const percentile = percentileAt(clientX - left, { width, small: width < SMALL });
    if (percentile !== picked.percentile) show({ percentile });
  };
  lines.addEventListener('pointermove', follow);
  lines.addEventListener('pointerdown', follow);

  if (!calm.matches) {
    const slowest = Math.max(...data.frames.map(({ ms }) => ms));
    runWhenSeen(section.querySelector<SVGSVGElement>('[data-chart=frames]')!, (share) => {
      time = share < 1 ? slowest * share : undefined;
      charts.get('frames')!();
    });
  }
}

/** Call `draw` with 0 now, and with a share that grows to 1 when the figure is seen. */
function runWhenSeen(figure: Element, draw: (share: number) => void): void {
  draw(0);
  whenSeen(figure, () => {
    const from = performance.now();
    const step = (now: number) => {
      const share = clamp((now - from) / FRAMES_MS);
      draw(share);
      if (share < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, .5);
}

/** Draw a chart now and after each change of its width. Returns how to draw it again. */
function connectChart(
  svg: SVGSVGElement,
  read: () => readonly [data: Measurements, picked: Picked],
): () => void {
  const host = svg.parentElement!;
  let width = 0;
  const draw = () => {
    if (!width) return;
    const { height, body, label } = drawChart(svg.dataset.chart as ChartName, width, ...read());
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.height = `${height}px`;
    svg.innerHTML = body;
    svg.setAttribute('aria-label', label);
  };
  new ResizeObserver(() => {
    if (host.clientWidth === width) return;
    width = host.clientWidth;
    draw();
  }).observe(host);
  return draw;
}

/** The figures of both stacks above a chart. */
function readOut(line: HTMLElement, rival: string, values: readonly string[]): void {
  line.querySelector('[data-rival]')!.textContent = rival;
  for (const [index, value] of line.querySelectorAll('b').entries()) {
    value.textContent = values[index];
  }
}

function connectPicker(picker: HTMLElement, show: (rival: string) => void): void {
  const buttons = picker.querySelectorAll('button');
  const list = picker.querySelector('select')!;
  const moveMark = textMark(list.parentElement!, list);
  const pick = (rival: string) => {
    press(buttons, list.value = rival);
    moveMark();
    show(rival);
  };
  for (const button of buttons) button.addEventListener('click', () => pick(button.value));
  list.addEventListener('change', () => pick(list.value));
  // A browser keeps the choice when the reader comes back to the page.
  pick(list.value);
}

/** One second of requests, which runs when it is seen. */
function startRace(
  section: HTMLElement,
  { stacks }: Measurements,
): { mark(rival: string): void } {
  const list = section.querySelector<HTMLElement>('.race')!;
  const rows = [...list.children].map((row, index) => ({
    row: row as HTMLElement,
    stack: stacks[index],
    svg: row.querySelector('svg')!,
    path: row.querySelector('path')!,
    rate: row.querySelector('em')!,
  }));

  let width = 0;
  new ResizeObserver(() => {
    if (list.clientWidth === width) return;
    width = list.clientWidth;
    const lane = rows[0].svg.clientWidth;
    const grid = gridFor(stacks[0].rate, lane, narrow.matches);
    byId('race').textContent = describeRace(grid.requests);
    for (const { stack, svg, path } of rows) {
      svg.setAttribute('viewBox', `0 0 ${+lane.toFixed(1)} ${grid.height}`);
      path.setAttribute('d', dots(stack.rate, grid));
    }
  }).observe(list);

  let frame = 0;
  const run = () => {
    cancelAnimationFrame(frame);
    const from = performance.now();
    const step = (now: number) => {
      const time = clamp((now - from) / SECOND_MS);
      for (const { stack, path, rate } of rows) {
        path.style.clipPath = time < 1 ? `inset(0 ${(100 - time * 100).toFixed(2)}% 0 0)` : '';
        rate.textContent = count(stack.rate * time);
      }
      if (time < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  section.querySelector('[data-again]')!.addEventListener('click', run);
  if (!calm.matches) whenSeen(list, run, .5);

  return {
    mark(rival) {
      for (const { row, stack } of rows) row.toggleAttribute('data-rival', stack.name === rival);
    },
  };
}
