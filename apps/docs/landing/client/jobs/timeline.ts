/**
 * The timeline of the jobs. A lane is a strand that grows with the time and swells with what it
 * holds: a worker holds one job, the queue and the API hold as many as there are.
 */
import { clamp, smooth } from '../motion.ts';
import type { Attempt, JobSystem } from './model.ts';

/** From `at` on, a lane has this share of its full height. */
type Level = readonly [at: number, share: number];
type Span = readonly [from: number, to: number];

/** The way from one height to the next. */
interface Slope {
  from: number;
  to: number;
  share: number;
  before: number;
  room: number;
}

const LANES = ['Queue', 'Worker 1', 'Worker 2', 'External API'] as const;
const QUEUE = 0;
const API = 3;
const LANE_GAP = 84;
const LONGEST = 84;
const SHORTEST = 24;
const QUARTER_TURN = [0, .16, .33, .5, .67, .84, 1].map((share) => share * Math.PI / 2);

export class Timeline {
  readonly #svg: SVGSVGElement;
  /** How many things the queue and the API hold at most. The height follows it slowly. */
  readonly #most = [1, 1];
  width = 0;

  constructor(svg: SVGSVGElement) {
    this.#svg = svg;
  }

  /** `moving` says that the time runs, so the drawing shows the present second. */
  draw(system: JobSystem, moving: boolean): void {
    this.width = this.#svg.clientWidth;
    if (!this.width) return;
    const { content, height } = new Picture(system, this.width, moving, this.#most);
    this.#svg.setAttribute('viewBox', `0 0 ${this.width} ${height}`);
    this.#svg.style.height = `${height}px`;
    this.#svg.innerHTML = content;
  }
}

/** One picture of the system at its present time. */
class Picture {
  readonly content: string;
  readonly height: number;
  readonly #system: JobSystem;
  readonly #width: number;
  readonly #isMoving: boolean;
  readonly #isSmall: boolean;
  /** The lanes start here. On a phone their names stand above them. */
  readonly #left: number;
  /** Half of the thickness of a strand. */
  readonly #half: number;
  readonly #bodyHeight: number;
  /** The length in which a strand swells to a body. */
  readonly #slope: number;
  /** First second in the picture, and the pixels of a second. */
  readonly #start: number;
  readonly #scale: number;
  readonly #seconds: number;

  constructor(system: JobSystem, width: number, isMoving: boolean, most: number[]) {
    const isSmall = width < 700;
    this.#system = system;
    this.#width = width;
    this.#isMoving = isMoving;
    this.#isSmall = isSmall;
    this.#left = isSmall ? 0 : 184;
    this.#half = isSmall ? 1.6 : 2;
    this.#bodyHeight = isSmall ? 34 : 46;
    this.#slope = isSmall ? 15 : 28;
    this.#seconds = clamp(system.time * 1.25, SHORTEST, LONGEST);
    this.#start = Math.max(0, system.time - this.#seconds);
    this.#scale = (width - this.#left - 5) / this.#seconds;
    this.height = this.#y(API) + this.#bodyHeight / 2 + (isSmall ? 32 : 40);

    const { bodies, texts } = this.#lanes(most);
    const clip = `M${this.#left} 0H${width}V${this.height}H${this.#left}Z`;
    this.content = `<clipPath id="jobs-clip"><path d="${clip}"/></clipPath>` +
      `<g clip-path="url(#jobs-clip)">${bodies}${texts}</g>${this.#axis()}${this.#names()}`;
  }

  #x(time: number): number {
    return this.#left + 2 + (time - this.#start) * this.#scale;
  }

  #y(lane: number): number {
    return (this.#isSmall ? 44 : 23) + LANE_GAP * lane;
  }

  /** What is still open ends at the present time. */
  #until(time = Infinity): number {
    return Math.min(time, this.#system.time);
  }

  #lanes(most: number[]): { bodies: string; texts: string } {
    const { jobs, calls, stops, outages, accepts, time } = this.#system;
    const attempts = jobs.flatMap((job) => job.attempts);

    // The queue has each message that no living worker holds.
    const waiting = joined(
      jobs.flatMap(({ from, attempts }) =>
        [from, ...attempts.filter(({ end }) => end === 'stopped').map(({ to }) => to!)]
          .map((start, index): Span => [start, this.#until(attempts[index]?.from)])
          .filter(([from, to]) => to - from > 1 || (this.#isMoving && to > from && to === time))
      ),
    );
    // The API has each open call, and the time in which it refuses calls.
    const open = joined(
      calls.filter(({ refused, from, to }) => !refused && this.#until(to) > from)
        .map(({ from, to }): Span => [from, this.#until(to)]),
    );

    // A strand ends in the body that is open now. Where that has just begun, it ends at its start.
    const present = [
      waiting,
      ...[0, 1].map((worker) =>
        attempts.filter((attempt) => attempt.worker === worker && attempt.end !== 'stopped')
          .map(({ from, to }): Span => [from, this.#until(to)])
      ),
      accepts ? open : [...open, [outages.at(-1)!.from, time] as const],
    ].map((spans) =>
      spans.filter(([, to]) => to > time - this.#slope * .2 / this.#scale).map(([from]) => from)
    );
    const reach = this.#slope / this.#scale;
    let bodies = '';
    for (const lane of LANES.keys()) {
      let from = 0;
      for (const stop of stops) {
        if (stop.worker !== lane - 1) continue;
        const last = attempts.find(({ worker, to }) => worker === stop.worker && to === stop.from);
        const to = last ? Math.max(last.from, stop.from - reach) : stop.from;
        bodies += this.#strand(from, to, lane);
        from = stop.to;
      }
      if (from >= time) continue;
      const to = present[lane].length ? Math.max(Math.min(...present[lane]), time - reach) : time;
      bodies += this.#strand(from, to, lane);
    }

    for (const [index, spans] of [waiting, open].entries()) {
      const now = this.#mostAtOnce(spans);
      most[index] = this.#isMoving ? most[index] + (now - most[index]) * .14 : now;
    }
    bodies += this.#bodies(waiting, QUEUE, most[0], 'waiting');

    let texts = '';
    for (const { from, to: end } of outages) {
      const to = this.#until(end);
      if (to <= from) continue;
      bodies += this.#body(from, to, API, 'failed');
      const refused = calls.filter((call) => call.refused && call.from >= from && call.from < to);
      if (!refused.length) continue;
      const free = open.filter(([a, b]) => a < from && b > from).map(([, b]) => Math.min(to, b));
      const text = `${refused.length} refused`;
      texts += this.#textIn(text, [Math.max(from, this.#start, ...free), to], API, {
        className: 'on-red',
        width: text.length * (this.#isSmall ? 6.8 : 7.8),
        atStart: true,
      });
    }
    bodies += this.#bodies(open, API, most[1], 'call');

    for (const { number, attempts: own } of jobs) {
      const lost = own.find(({ end }) => end === 'stopped');
      if (lost && this.#mostAtOnce(waiting) === 1) {
        texts += this.#textIn(
          'until the lease ends',
          [lost.to!, this.#until(lost.leaseEnd)],
          QUEUE,
          { className: 'strong', width: this.#isSmall ? 130 : 142, atStart: true },
        );
      }
      for (const [index, attempt] of own.entries()) {
        const { from, to, end } = attempt;
        const span: Span = [from, this.#until(to)];
        const lane = attempt.worker + 1;
        const isLost = end === 'stopped';
        const kind = isLost ? 'waiting' : end === 'failed' ? 'failed' : 'job';
        bodies += this.#body(...span, lane, kind, isLost);
        texts += this.#textIn(`${number}`, span, lane, {
          className: isLost ? 'strong' : end === 'failed' ? 'number on-red' : 'number',
          width: `${number}`.length * (this.#isSmall ? 7.6 : 9),
        });
        texts += this.#pause(own[index - 1], attempt, attempts);
      }
    }
    const again = calls.find(({ repeated }) => repeated);
    if (
      again && this.#mostAtOnce(open) === 1 && this.#x(again.from) - this.#left > 200 &&
      !open.some(([from, to]) => from < again.from && to > again.from - 190 / this.#scale)
    ) texts += this.#textBefore('same key, no second effect', again.from, API, 'strong');
    return { bodies, texts };
  }

  /** The time until the next attempt, when the strand in front of it is free. */
  #pause(before: Attempt | undefined, attempt: Attempt, all: readonly Attempt[]): string {
    const { from, worker } = attempt;
    if (before?.end !== 'stopped' || this.#x(from) - this.#left < 130) return '';
    const isTaken = all.some((other) =>
      other !== attempt && other.worker === worker && other.from < from &&
      this.#until(other.to) > before.from
    );
    if (isTaken) return '';
    const seconds = Math.round(from - before.from);
    return this.#textBefore(`${seconds} s later`, from, worker + 1, 'pause');
  }

  /** The strand of a lane is there while its process runs. */
  #strand(from: number, to: number, lane: number): string {
    const start = Math.max(this.#left - 4, this.#x(from));
    const end = this.#x(to);
    if (end <= start) return '';
    const path = `M${start.toFixed(1)} ${this.#y(lane)}H${end.toFixed(1)}`;
    return `<path class="strand" stroke-width="${this.#half * 2}" d="${path}"/>`;
  }

  /** Most things that a lane holds at the same time in this picture. */
  #mostAtOnce(spans: readonly Span[]): number {
    const counts = spans.filter(([, to]) => to > this.#start)
      .map(([time]) => spans.filter(([from, to]) => from <= time && to > time).length);
    return Math.max(1, ...counts);
  }

  /** The bodies of a lane that holds many things. */
  #bodies(spans: readonly Span[], lane: number, most: number, kind: string): string {
    const times = [...new Set(spans.flat())].sort((a, b) => a - b);
    const bodies: Level[][] = [];
    let levels: Level[] = [];
    let before = 0;
    for (const time of times) {
      const count = spans.filter(([from, to]) => from <= time && to > time).length;
      if (count === before) continue;
      levels.push([this.#x(time), Math.min(1, count / most)]);
      before = count;
      if (count) continue;
      bodies.push(levels);
      levels = [];
    }
    return bodies.map((levels) => {
      const end = levels.at(-1)![0];
      // Where the API goes on refusing calls, another body follows at once.
      const goesOn = lane === API &&
        this.#system.outages.some(({ from, to }) =>
          this.#x(from) < end - 1 && this.#x(this.#until(to)) > end
        );
      return this.#swelling(levels, lane, kind, goesOn);
    }).join('');
  }

  #body(from: number, to: number, lane: number, kind: string, cut = false): string {
    const [start, end] = [this.#x(from), this.#x(to)];
    if (end - start <= 1 || end <= this.#left - 40) return '';
    return this.#swelling([[start, 1], [end, 0]], lane, kind, cut);
  }

  /**
   * The outline of a swelling. Each height goes over into the next one as a drop does: hollow at
   * the foot and round at the shoulder. With `cut` no strand follows, so it ends round.
   */
  #swelling(levels: readonly Level[], lane: number, kind: string, cut: boolean): string {
    if (levels.at(-1)![0] < this.#left - 40) return '';
    const slopes = this.#slopes(levels);
    const full = this.#bodyHeight / 2 - this.#half;
    const now = this.#x(this.#system.time);
    const points: Level[] = [];
    for (const [index, { from, to, share, before, room }] of slopes.entries()) {
      const rises = share > before;
      const own = Math.min(this.#slope, room);
      const start = rises ? from : from - own;
      const length = to - from + own;
      const base = this.#half + before * full;
      // How much of the strand is there after the body.
      const after = index < slopes.length - 1
        ? 1
        : cut
        ? 0
        : clamp((now - to - this.#slope * .2) / (this.#slope * .7));
      const height = (share - before) * full - (rises ? 0 : this.#half * (1 - clamp(after * 4)));
      const foot = .34 * after;
      const shoulder = 1 - foot;
      // A high step is round at its shoulder, a low one is a soft slope.
      const steep = Math.min(1, Math.abs(height) / length / .7);
      const add = (u: number, v: number) =>
        points.push([start + length * u, base + height * (v * steep + (1 - steep) * smooth(u))]);
      const [first, second] = rises ? [foot, shoulder] : [shoulder, foot];
      for (const angle of QUARTER_TURN) {
        add(first * Math.sin(angle), first * (1 - Math.cos(angle)));
      }
      for (const angle of QUARTER_TURN) {
        add(first + second * (1 - Math.cos(angle)), first + second * Math.sin(angle));
      }
    }
    const y = this.#y(lane);
    const side = (line: readonly Level[], sign: number) =>
      line.map(([x, height]) => `${x.toFixed(1)} ${(y + sign * height).toFixed(1)}`).join('L');
    const path = `M${side(points, -1)}L${side(points.toReversed(), 1)}Z`;
    const end = slopes.at(-1)!.to;
    const round = cut || now - end < this.#slope * .2
      ? ''
      : `<circle class="${kind}" cx="${end.toFixed(1)}" cy="${y}" r="${this.#half}"/>`;
    return `<path class="${kind}" d="${path}"/>${round}`;
  }

  #slopes(levels: readonly Level[]): Slope[] {
    const width = this.#slope;
    const slopes: Slope[] = [];
    // Small steps that follow each other become one slope.
    for (const [at, share] of levels) {
      const last = slopes.at(-1);
      const before = last?.share ?? 0;
      if (last && share > before === last.share > last.before && at - last.to < width * .7) {
        Object.assign(last, { share, to: at });
      } else slopes.push({ from: at, to: at, share, before, room: 0 });
    }
    // The end always has the room to close as a drop, also when something has just come in.
    const [top, end] = [slopes.at(-2), slopes.at(-1)!];
    if (top && top.share > top.before) {
      top.to = clamp(end.from - width * 1.6, top.from, top.to);
    }
    for (const [index, slope] of slopes.entries()) {
      const [previous, next] = [slopes[index - 1], slopes[index + 1]];
      let room = width;
      if (slope.share > slope.before) {
        if (next) room = (next.from - slope.to) * (next.share < next.before ? .5 : 1);
      } else if (previous) {
        room = (slope.from - previous.to) * (previous.share > previous.before ? .5 : 1);
      }
      slope.room = Math.max(0, room);
    }
    // A body begins as a small drop and gets its height with its length.
    for (const [index, slope] of slopes.entries()) {
      const next = slopes[index + 1];
      if (!next || slope.share <= slope.before || next.share >= slope.share) continue;
      const low = Math.max(slope.before, next.share);
      const length = next.from - slope.from;
      const grown = Math.max(
        Math.min(.6, length / this.#bodyHeight * .85),
        (length - width * .8) / (this.#bodyHeight * .75),
      );
      slope.share = next.before = low + (slope.share - low) * Math.min(1, grown);
    }
    return slopes;
  }

  /** A text in a body: in the middle, or at its start. It appears when the body has the room. */
  #textIn(
    text: string,
    [from, to]: Span,
    lane: number,
    { className, width, atStart = false }: { className: string; width: number; atStart?: boolean },
  ): string {
    const [start, end] = [this.#x(from), this.#x(to)];
    const room = end - start - width - this.#slope * (atStart ? 1.6 : .7);
    if (room <= 0) return '';
    const x = atStart ? start + this.#slope * .8 : (start + end) / 2;
    const anchor = atStart ? 'start' : 'middle';
    const opacity = Math.min(1, room / 5).toFixed(2);
    return `<text class="${className}" x="${x.toFixed(1)}" y="${
      this.#y(lane) + 5
    }" text-anchor="${anchor}" opacity="${opacity}">${text}</text>`;
  }

  /** A text above the strand that ends where something starts. */
  #textBefore(text: string, time: number, lane: number, className: string): string {
    const x = (this.#x(time) - 4).toFixed(1);
    const y = this.#y(lane) - (this.#isSmall ? 8 : 10);
    return `<text class="${className}" x="${x}" y="${y}" text-anchor="end">${text}</text>`;
  }

  #axis(): string {
    const { time } = this.#system;
    const step = this.#seconds < 40 ? 5 : this.#seconds < 64 ? 10 : 20;
    const y = this.height - 4;
    const left = this.#left;
    const present = Math.min(this.#width - 20, Math.max(left + 20, this.#x(time)));
    let texts = '';
    for (
      let second = Math.ceil(this.#start / step) * step;
      second <= this.#start + this.#seconds;
      second += step
    ) {
      const x = this.#x(second);
      const isFirst = x < left + 16;
      // A number makes room for the present time, and for the edge.
      const free = this.#isMoving ? clamp((Math.abs(x - present) - 52) / 26) : 1;
      if (!free) continue;
      const opacity = free * (isFirst ? clamp(1 - (left + 2 - x) / 16) : 1);
      texts += `<text x="${(isFirst ? left : x).toFixed(1)}" y="${y}" opacity="${
        opacity.toFixed(2)
      }" text-anchor="${isFirst ? 'start' : 'middle'}">${second} s</text>`;
    }
    if (!this.#isMoving) return texts;
    return `${texts}<text class="strong" x="${present.toFixed(1)}" y="${y}" text-anchor="middle">${
      Math.round(time)
    } s</text>`;
  }

  /** The name of a lane, and what it does at this moment. */
  #names(): string {
    const { jobs, calls, isUp, accepts, time } = this.#system;
    const waiting = jobs.filter(({ to, running }) => to === undefined && !running).length;
    const open = calls.filter(({ to }) => time < to).length;
    const worker = (index: number) => {
      if (!isUp[index]) return 'stopped';
      const job = jobs.find(({ running }) => running?.worker === index);
      if (!job) return 'idle';
      const retry = Math.min(3, job.running!.retries);
      return `job ${job.number}${retry ? `, retry ${retry}` : ''}`;
    };
    const states = [
      waiting ? `${waiting} waiting` : 'empty',
      worker(0),
      worker(1),
      accepts ? (open ? `${open} open ${open > 1 ? 'calls' : 'call'}` : 'ready') : 'refuses calls',
    ];
    return LANES.map((name, lane) => {
      const isBad = states[lane] === 'stopped' || (lane === API && !accepts);
      const y = this.#y(lane);
      const place = this.#isSmall
        ? `x="${this.#width}" y="${y - 28}" text-anchor="end"`
        : `x="0" y="${y + 17}"`;
      return `<text class="lane" x="0" y="${y + (this.#isSmall ? -28 : -4)}">${name}</text>` +
        `<text ${isBad ? 'class="error" ' : ''}${place}>${states[lane]}</text>`;
    }).join('');
  }
}

/** Where one thing starts as another one ends, both have the same time. */
function joined(spans: readonly Span[]): Span[] {
  return spans.map(([from, to]) => [
    from,
    spans.find(([start]) => Math.abs(start - to) < .5)?.[0] ?? to,
  ]);
}
