/** What the landing page says about the measurements has to follow from them. */
import { assert, assertEquals } from '@std/assert';
import { drawChart } from '../../landing/client/benchmarks/charts.ts';
import { dots, gridFor } from '../../landing/client/benchmarks/race.ts';
import { measurements } from '../../landing/benchmarks.ts';
import {
  describeFactor,
  describeLoad,
  describeRestart,
  findStack,
  FIRST_RIVAL,
  P99,
  PERCENTILES,
  US,
} from '../../landing/data/benchmarks.ts';
import type { Receipts } from '../../content/benchmark-model.ts';
import { receipts } from '../../content/benchmarks.ts';

const { cells }: Receipts = receipts;
const { stacks, typescript, pages, cache } = measurements;
const [first, ...others] = stacks;

Deno.test('NetScript has the most requests per second and the shortest time at every percentile', () => {
  assertEquals(first.name, US);
  for (const stack of others) {
    assert(first.rate > stack.rate, stack.name);
    for (const [index, percentile] of PERCENTILES.entries()) {
      assert(first.times[index] < stack.times[index], `${percentile} of ${stack.name}`);
    }
  }
});

Deno.test('the p99 of the API is the lowest of these stacks on 1, 2 and 4 vCPUs', () => {
  for (const cpu of [1, 2, 4]) {
    const cell = cells[`raw.${cpu}`];
    for (const { id, name } of others) {
      assert(cell[first.id].p[P99] < cell[id].p[P99], `${name} on ${cpu}`);
    }
  }
});

Deno.test('NetScript is the first TypeScript stack in all six settings, with the lowest p99', () => {
  assertEquals(typescript.flat().length, 6);
  for (const [best, ...rest] of typescript.flat()) {
    assertEquals(best.name, US);
    assert(rest.length >= 3);
  }
  const ids = ['express-prisma', 'fastify-prisma', 'nestjs', 'nextjs', 'adonis'];
  for (const cell of Object.values(cells)) {
    for (const id of ids) {
      if (cell[id]) assert(cell[first.id].p[P99] < cell[id].p[P99], id);
    }
  }
});

Deno.test('the sentences have the numbers of the picked stack', () => {
  assertEquals(describeFactor(measurements, FIRST_RIVAL), '5.6 times the requests of Next.js');
  assert(describeRestart(measurements, 'Spring Boot').endsWith('Spring Boot needs two minutes.'));
  for (const { name } of others) {
    assert(describeFactor(measurements, name).endsWith(`the requests of ${name}`));
    // No sentence claims a lead that the data does not have.
    const lead = /takes ([\d.,]+) times/.exec(describeLoad(measurements, name))?.[1];
    assert(lead === undefined || Number(lead) > 1, name);
  }
});

Deno.test('a page of NetScript has a fifth of the JavaScript, and Redis answers nine of ten reads', () => {
  assertEquals(Math.round(pages.script.rival / pages.script.us), 5);
  for (const { name, rate } of pages.runtimes) assert(rate > pages.rival * 9, name);
  assert(cache.hits / (cache.hits + cache.misses) > .9);
});

Deno.test('every chart draws every rival on a phone and on a wide page', () => {
  const names = [
    ...['percentiles', 'radar', 'memory', 'restart', 'load', 'typescript-api'] as const,
    ...['typescript-app', 'pages', 'script', 'cache', 'starts'] as const,
  ];
  for (const name of names) {
    for (const width of [320, 1296]) {
      for (const { name: rival } of others) {
        const { height, body, label } = drawChart(name, width, measurements, {
          rival,
          percentile: P99,
        });
        assert(height > 80 && height < 600, `${name} is ${height} tall`);
        assert(!/NaN|undefined|Infinity/.test(body + label), `${name}, ${rival}, ${width}`);
        assert(label.length > 20, name);
      }
    }
  }
});

Deno.test('a race has one dot for each group of requests, and the first stack fills the width', () => {
  const grid = gridFor(first.rate, 1000, false);
  const count = (rate: number) => dots(rate, grid).split('M').length - 1;
  assertEquals(count(first.rate), Math.round(first.rate / grid.requests));
  const rival = findStack(measurements, FIRST_RIVAL);
  assertEquals(count(rival.rate), Math.round(rival.rate / grid.requests));
  assert(Math.ceil(count(first.rate) / 3) * grid.pitch <= 1000.01);
});

Deno.test('the radar says where another stack is ahead', () => {
  const describe = (rival: string) =>
    drawChart('radar', 900, measurements, { rival, percentile: P99 }).label;
  for (const { name, memory } of others) {
    const ahead = `NetScript is ahead of ${name} on every axis`;
    const isLighter = memory < first.memory;
    assert(describe(name).endsWith(isLighter ? `${ahead} except memory.` : `${ahead}.`), name);
  }
});
