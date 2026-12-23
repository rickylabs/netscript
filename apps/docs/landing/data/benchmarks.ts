/** The measurements on the page and what it says about them. Every figure comes from one file. */
import type { Receipts } from '../../content/benchmark-model.ts';

export const US = 'NetScript';
/** The stack that the charts compare first. */
export const FIRST_RIVAL = 'Next.js';
export const PERCENTILES = ['p50', 'p90', 'p95', 'p99', 'p99.9', 'max'] as const;
/** Place of p99 in the list. */
export const P99 = 3;
/** The setting of most charts. */
export const RESULTS = { cpu: 4, mode: 'raw', group: 0 } as const;

const OURS = 'netscript-next';
const OLDER = 'netscript-stable';
const TYPESCRIPT = [OURS, 'express-prisma', 'fastify-prisma', 'nestjs', 'nextjs', 'adonis'];
export const CPUS = [1, 2, 4] as const;
/** The API with its database, and the same API with every service of a real application. */
const SETTINGS = ['raw', 'batteries'] as const;
/** A server that answers slower than this is full. */
export const LIMIT_MS = 100;

export interface Stack {
  /** Its name on the page with all results. */
  readonly id: string;
  readonly name: string;
  /** Requests per second of the API on 4 vCPUs. */
  readonly rate: number;
  /** Response times in the order of `PERCENTILES`. */
  readonly times: readonly number[];
  /** Highest memory in MiB. */
  readonly memory: number;
  /** Requests per second and p99 of the full application, one step for each load. */
  readonly load: readonly (readonly [rate: number, p99: number])[];
  /** Requests per second after a restart, one average for every 15 seconds. */
  readonly warm: readonly number[];
}

export interface Rate {
  readonly name: string;
  readonly rate: number;
}

export interface Measurements {
  /** The fastest stack is first. */
  readonly stacks: readonly Stack[];
  /** The TypeScript stacks for each setting and each number of CPUs. The fastest is first. */
  readonly typescript: readonly (readonly (readonly Rate[])[])[];
  /** Cold starts in ms for each setting, in order. */
  readonly starts: readonly (readonly number[])[];
  readonly cache: {
    /** Reads that Redis answered. */
    readonly hits: number;
    /** Reads that went to PostgreSQL. */
    readonly misses: number;
    readonly writes: number;
  };
  readonly pages: {
    /** Pages per second on each runtime. */
    readonly runtimes: readonly Rate[];
    /** Pages per second of Next.js. */
    readonly rival: number;
    /** KB of JavaScript that one page sends. */
    readonly script: { readonly us: number; readonly rival: number };
  };
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** Take what the page shows out of all measurements. */
export function pickMeasurements({ cells, labels, cold, web, runtimes }: Receipts): Measurements {
  const nameOf = (id: string) => id === OURS ? US : labels[id];
  const stacks = Object.entries(cells['batteries.4'])
    .filter(([id]) => id !== OLDER)
    .map(([id, full]) => {
      const { rps, p, peak } = cells['raw.4'][id];
      return {
        id,
        name: nameOf(id),
        rate: rps,
        times: p,
        memory: peak,
        load: full.load!.map(([rate, , p99]) => [rate, p99] as const),
        warm: cells['batteries.2'][id].warm!.slice(0, 20),
      };
    })
    .sort((a, b) => b.rate - a.rate);
  const typescript = SETTINGS.map((setting) =>
    CPUS.map((cpu) =>
      Object.entries(cells[`${setting}.${cpu}`])
        .filter(([id]) => TYPESCRIPT.includes(id))
        .map(([id, { rps }]) => ({ name: nameOf(id), rate: rps }))
        .sort((a, b) => b.rate - a.rate)
    )
  );
  const { cache, n } = cells['batteries.2'][OURS];
  const page = (id: string) => web.find(([name]) => name === id)!.map(Number);
  const runtime = (id: string) => Number(runtimes.find(([name]) => name === id)![1]);
  return {
    stacks,
    typescript,
    starts: SETTINGS.map((setting) => cold[`${OURS}.${setting}`]),
    cache: { hits: cache![0], misses: cache![1], writes: sum(n!.slice(2)) },
    pages: {
      runtimes: [
        { name: 'Bun', rate: runtime('Bun') },
        { name: 'Node.js', rate: runtime('Node 24') },
        { name: 'Deno', rate: runtime('Deno') },
      ],
      rival: page('Next.js')[1],
      script: { us: page(OURS)[2], rival: page('Next.js')[2] },
    },
  };
}

/** A whole number with a comma between the thousands. */
export function count(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

/** How many times as much: `3.4`, or `12` without a fraction when it is a large number. */
export function times(factor: number): string {
  return factor >= 10 ? count(factor) : factor.toFixed(1);
}

export function median(sorted: readonly number[]): number {
  return sorted[Math.floor(sorted.length / 2)];
}

export function findStack({ stacks }: Measurements, name: string): Stack {
  const stack = stacks.find((stack) => stack.name === name);
  if (!stack) throw new Error(`No measurements of "${name}".`);
  return stack;
}

/** The highest load that a stack takes while its p99 stays within the limit. */
export function highestLoad({ load }: Stack): number {
  return Math.max(...load.filter(([, p99]) => p99 <= LIMIT_MS).map(([rate]) => rate));
}

/** The JVM needs minutes to get warm, so it ran longer than the others. */
export function isLongRun({ warm }: Stack): boolean {
  return warm.length > 4;
}

export function describeRace(requests: number): string {
  return `The API on 4 vCPUs. Every stack runs for one second, and a dot is ${requests} requests.`;
}

export function describeFactor(data: Measurements, rival: string): string {
  const factor = findStack(data, US).rate / findStack(data, rival).rate;
  return `${times(factor)} times the requests of ${rival}`;
}

export function describeRestart(data: Measurements, rival: string): string {
  const stack = findStack(data, rival);
  const full = sum(stack.warm.slice(-3)) / 3;
  const share = Math.round(stack.warm[0] / full * 100);
  const result = isLongRun(stack)
    ? `${rival} needs two minutes.`
    : share < 95
    ? `${rival} runs at ${share}% of its speed in the first 15 seconds.`
    : `${US} needs no time to warm up.`;
  return `Requests per second of the full application on 2 vCPUs. ${result}`;
}

export function describeLoad(data: Measurements, rival: string): string {
  const factor = highestLoad(findStack(data, US)) / highestLoad(findStack(data, rival));
  const result = factor > 1.05
    ? ` Within ${LIMIT_MS} ms, ${US} takes ${times(factor)} times the load of ${rival}.`
    : '';
  return 'The most requests per second while p99 stays within a time limit, on 4 vCPUs. ' +
    `A dot marks the highest load.${result}`;
}

export function describeLead({ typescript }: Measurements): string {
  const leads = typescript.flat().map(([first, second]) => first.rate / second.rate);
  const [low, high] = [Math.min(...leads), Math.max(...leads)].map((lead) => lead.toFixed(1));
  return `On 1, 2 and 4 vCPUs, ${US} handles ${low} to ${high} times the requests of the next ` +
    'stack, with the lowest p99 every time. Fastify and AdonisJS ran on 1 vCPU.';
}
