/** Charts of bodies. The area of a body and the width of an arm are the value. */
import { count, US } from '../../data/benchmarks.ts';
import { bridge } from '../shapes.ts';
import { type Amount, body, type Chart, dot, fixed, text } from './drawing.ts';

/** Where the reads and the writes of one run go. */
export const cache: Chart = ({ cache: { hits, misses, writes } }, { width, small }) => {
  const reads = hits + misses;
  const queries = misses + writes;
  const size = small ? Math.min(78, width * .206) : Math.min(108, width * .15);
  const radius = (value: number) => size * Math.sqrt(value / reads);
  const half = (value: number) => size * .56 * value / hits;
  const space = small ? 5 : 7;
  const below = size * 2 + (small ? 34 : 40);
  const right = width - radius(hits);
  const lower = below + radius(queries);
  const from = {
    reads: { x: size, y: size + 1, r: size },
    writes: { x: size, y: lower, r: radius(writes) },
  };
  const to = {
    redis: { x: right, y: size + 1, r: radius(hits) },
    postgres: { x: right, y: lower, r: radius(queries) },
  };
  const arm = (
    a: keyof typeof from,
    b: keyof typeof to,
    value: number,
    name: string,
    { phi, near = 1.7, bend = 0 }: { phi: number; near?: number; bend?: number },
  ) => {
    const end = { ...to[b], phi: Math.asin(half(value) / to[b].r) + .3 };
    return `<path class="${name}" d="${bridge(from[a], end, half(value), { bend, phi, near })}"/>`;
  };
  const amount = (value: number, name: string, fill: string, ink: string): Amount => ({
    value: count(value),
    name,
    fill,
    ink,
    scale: .84,
  });
  const store = (name: keyof typeof to, value: number, label: string) => {
    const { x, y, r } = to[name];
    return dot(x, y, r + space, 'hole') +
      body(to[name], amount(value, label, 'fill-base', 'strong'));
  };
  const share = Math.round(hits / reads * 100);
  const shareSize = small ? 31 : 92;
  const middle = (from.reads.x + size + to.redis.x - to.redis.r - space) / 2;
  return {
    height: Math.round(below + radius(queries) * 2 + 2),
    label: `${count(reads)} reads: ${count(hits)} answered by Redis, ${count(misses)} by ` +
      `PostgreSQL. ${count(writes)} writes, all in PostgreSQL.`,
    body: arm('reads', 'redis', hits, 'fill-us', { phi: .92, near: small ? 1.5 : 1.7 }) +
      arm('reads', 'postgres', misses, 'fill-us', { phi: .42, bend: small ? -.06 : -.05 }) +
      arm('writes', 'postgres', writes, 'fill-rival', { phi: .8 }) +
      body(from.reads, amount(reads, 'Reads', 'fill-us', 'on-us')) +
      body(from.writes, amount(writes, 'Writes', 'fill-rival', 'on-rival')) +
      store('redis', hits, 'Redis') + store('postgres', queries, 'PostgreSQL') +
      `<text x="${fixed(middle)}" y="${fixed(from.reads.y + shareSize * .35)}" ` +
      `class="value on-us" style="font-size:${shareSize}px" text-anchor="middle">${share}%</text>`,
  };
};

/** Pages per second on each runtime, and Next.js. */
export const pages: Chart = ({ pages: { runtimes, rival } }, { width, small }) => {
  const space = small ? 7 : 12;
  const apart = small ? 18 : 46;
  const most = Math.max(...runtimes.map(({ rate }) => rate));
  const share = Math.sqrt(rival / most);
  const widths = runtimes.reduce((sum, { rate }) => sum + Math.sqrt(rate / most), share) * 2;
  const size = Math.min(140, (width - space - apart) / widths);
  const y = size + 1;
  let left = 0;
  const bodies = runtimes.map(({ name, rate }) => {
    const r = size * Math.sqrt(rate / most);
    const place = { x: left + r, y, r };
    left += r * 2 + space;
    return body(place, {
      value: count(rate),
      name: small ? name : `${US}, ${name}`,
      fill: 'fill-us',
      ink: 'on-us',
      scale: 1.1,
    });
  });
  const last = { x: left - space + apart + size * share, r: size * share };
  const under = y + last.r;
  // On a phone the bodies have room for one name, and the other one joins them from below.
  const whose = small ? text(size * 2 + space / 2, size * 2 + 13, US, 'name strong', 'middle') : '';
  return {
    height: Math.round(size * 2 + (small ? 20 : 2)),
    label: `Pages per second. ${US}: ${
      runtimes.map(({ name, rate }) => `${count(rate)} with ${name}`).join(', ')
    }. Next.js: ${count(rival)}.`,
    body: bodies.join('') + whose + dot(last.x, y, last.r, 'fill-rival') +
      `<text x="${fixed(last.x)}" y="${fixed(under + (small ? 24 : 36))}" class="value" ` +
      `style="font-size:${small ? 20 : 32}px" text-anchor="middle">${count(rival)}</text>` +
      text(last.x, under + (small ? 43 : 58), 'Next.js', 'name strong', 'middle'),
  };
};

/** The script files of one page. Nothing has no body, so its number stands alone. */
export const script: Chart = ({ pages: { script: { us, rival } } }, { width, small }) => {
  const r = Math.min(116, width * .29);
  const kb = (value: number) => `${Math.round(value)} KB`;
  const y = r + 1;
  const size = small ? 60 : 84;
  return {
    height: Math.round(r * 2 + 2),
    label: `${US} loads ${kb(us)} of JavaScript, Next.js ${kb(rival)}.`,
    body:
      `<text x="-3" y="${fixed(y + size * .3)}" class="value" style="font-size:${size}px">${
        kb(us)
      }</text>` +
      text(0, y + size * .3 + (small ? 25 : 32), US, 'name strong') +
      body(
        { x: width - r, y, r },
        { value: kb(rival), name: 'Next.js', fill: 'fill-rival', ink: 'on-rival' },
      ),
  };
};
