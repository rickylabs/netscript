/**
 * The log is one strand with a body for each commit. A receiver has an arm to the last commit that
 * it got. The stream has a second arm, to the open page.
 */
import { calm, clamp, narrow, svg } from '../motion.ts';
import { writeCode } from '../paint.ts';
import { type Body, bridge, curve, disc, type Line, outline, root } from '../shapes.ts';
import { type ChangeLog, type Entry, isDelivered, RECEIVERS } from './model.ts';
import { Spring } from './spring.ts';

/** Where everything stands, in pixels of the figure. */
interface Layout {
  readonly isSmall: boolean;
  /** The log has the room for a few words only. */
  readonly isBrief: boolean;
  readonly places: number;
  readonly rowHeight: number;
  readonly top: number;
  readonly logX: number;
  readonly commitR: number;
  readonly receiverX: number;
  readonly receiverR: number;
  /** Half of the thickness of a strand. */
  readonly half: number;
  /** Where the arm of the stream reaches the page. */
  readonly page: number;
}

interface Node {
  readonly item: HTMLElement;
  readonly y: Spring;
  readonly r: Spring;
  goal: number;
  size: number;
  /** A commit is dark while somebody waits for it. */
  isDark: boolean;
  dark: number;
  isLeaving: boolean;
}

interface Receiver {
  readonly index: number;
  readonly group: SVGGElement;
  readonly arm: SVGPathElement;
  readonly pageArm?: SVGPathElement;
  readonly body: SVGCircleElement;
  readonly name: SVGTextElement;
  readonly y: Spring;
  /** How far its arm reaches, from 0 to 1. */
  readonly reach: Spring;
  readonly beat: Spring;
  at?: Node;
  isUp: boolean;
}

/** A drop that brings a commit to a receiver, or a change to the page. */
interface Signal {
  readonly receiver: Receiver;
  readonly toPage: boolean;
  readonly arrive: () => void;
  wait: number;
  progress: number;
}

const DROP = 'M-27 0C-14 -3.4 -11 -9 0 -9C11 -9 14 -3.4 27 0C14 3.4 11 9 0 9C-11 9 -14 3.4 -27 0Z';
const STEP = .008;

export class LogPicture {
  readonly #figure: HTMLElement;
  readonly #log: ChangeLog;
  readonly #box: HTMLElement;
  readonly #list: HTMLElement;
  readonly #page: HTMLElement;
  readonly #pale: SVGGElement;
  readonly #dark: SVGGElement;
  readonly #drops: SVGGElement;
  readonly #receivers: readonly Receiver[];
  readonly #nodes = new Map<Entry['id'], Node>();
  #signals: Signal[] = [];
  #layout: Layout;
  #frame = 0;
  #last = 0;

  constructor(figure: HTMLElement, log: ChangeLog) {
    this.#figure = figure;
    this.#log = log;
    this.#box = figure.querySelector<HTMLElement>('.log')!;
    this.#list = figure.querySelector<HTMLElement>('.log ol')!;
    this.#page = figure.querySelector<HTMLElement>('.open')!;
    const drawing = figure.querySelector('svg')!;
    this.#pale = svg('g', drawing, { class: 'pale' });
    this.#dark = svg('g', drawing, { class: 'dark' });
    this.#receivers = RECEIVERS.map((name, index) => {
      const group = svg('g', drawing, { class: 'dark' });
      const receiver: Receiver = {
        index,
        group,
        arm: svg('path', group),
        pageArm: index === 0 ? svg('path', group) : undefined,
        body: svg('circle', group),
        name: svg('text', group, { 'text-anchor': 'middle' }),
        y: new Spring(0),
        reach: new Spring(0),
        beat: new Spring(0),
        isUp: true,
      };
      receiver.name.textContent = name;
      return receiver;
    });
    this.#drops = svg('g', drawing, { class: 'drops' });
    this.#layout = this.#measure();
    this.settle();
  }

  /** Measure again, and stand still at the present state of the log. */
  settle(): void {
    this.#layout = this.#measure();
    this.#aim();
    this.#rest();
  }

  /** Go to the present state of the log. */
  update(): void {
    this.#aim();
    if (calm.matches) this.#rest();
    else this.#run();
  }

  /** Send a drop to a receiver. The one of the stream goes on to the page. */
  send(index: number, shown?: () => void): void {
    if (calm.matches) return shown?.();
    const receiver = this.#receivers[index];
    const arrive = () => {
      receiver.beat.speed += 9;
      if (!shown) return;
      this.#signals.push({ receiver, toPage: true, arrive: shown, wait: .05, progress: 0 });
    };
    this.#signals.push({ receiver, toPage: false, arrive, wait: .16, progress: 0 });
    this.#run();
  }

  #measure(): Layout {
    const figure = this.#figure.getBoundingClientRect();
    const box = this.#box.getBoundingClientRect();
    const page = this.#page.getBoundingClientRect();
    const isSmall = narrow.matches;
    const isBrief = isSmall || box.width < 640;
    const places = isSmall ? 5 : 6;
    const rowHeight = isSmall ? 50 : 56;
    const receiverR = isSmall ? 35 : Math.min(46, box.width * .06 + 4);
    const x = box.left - figure.left;
    const width = isSmall
      ? Math.max(122, Math.min(box.width > 500 ? 260 : 150, box.width * .37))
      : isBrief
      ? box.width * .4
      : Math.min(box.width - 270, 520);
    this.#box.style.setProperty('--height', `${places * rowHeight}px`);
    this.#box.style.setProperty('--text', `${width - (isSmall ? 20 : 26)}px`);
    return {
      isSmall,
      isBrief,
      places,
      rowHeight,
      top: this.#list.getBoundingClientRect().top - figure.top,
      logX: x + width,
      commitR: isSmall ? 8 : 9,
      receiverX: x + box.width - receiverR - (isSmall ? 0 : 8),
      receiverR,
      half: isSmall ? 3 : 3.8,
      page: isSmall ? page.top - figure.top : page.left - figure.left - 12,
    };
  }

  /** Give everything its goal. */
  #aim(): void {
    const { top, rowHeight, places, isBrief, commitR } = this.#layout;
    const entries = this.#log.entries(places);
    for (const [place, entry] of entries.entries()) {
      const goal = top + (place + .5) * rowHeight;
      const before = this.#nodes.get(entries[place - 1]?.id);
      const node = this.#nodes.get(entry.id) ??
        this.#addNode(entry.id, before && this.#nodes.size > 1 ? before.y.value : goal);
      const text = isBrief ? entry.brief : entry.sql;
      const code = node.item.firstElementChild!;
      if (code.textContent !== text) {
        if (text === entry.sql && entry.id !== 'more') writeCode(code, text);
        else code.textContent = text;
      }
      node.item.toggleAttribute('data-done', isDelivered(entry));
      Object.assign(node, { goal, size: commitR, isLeaving: false });
    }
    const last = entries.findLast(isDelivered);
    for (const [id, node] of this.#nodes) {
      const entry = entries.find((other) => other.id === id);
      node.isDark = entry ? !isDelivered(entry) || entry === last : false;
      if (!entry) Object.assign(node, { goal: top - rowHeight / 2, size: 0, isLeaving: true });
    }
    for (const receiver of this.#receivers) {
      const { index } = receiver;
      const entry = entries.findLast(({ received }) => received > index) ?? entries[0];
      receiver.at = this.#nodes.get(entry.id);
      receiver.isUp = index > 0 || this.#log.isStreamUp;
      receiver.group.toggleAttribute('data-down', !receiver.isUp);
    }
  }

  #addNode(id: Entry['id'], y: number): Node {
    const item = document.createElement('li');
    item.append(document.createElement('code'));
    this.#list.append(item);
    const node: Node = {
      item,
      y: new Spring(y),
      r: new Spring(0),
      goal: y,
      size: 0,
      isDark: true,
      dark: 1,
      isLeaving: false,
    };
    this.#nodes.set(id, node);
    return node;
  }

  #rest(): void {
    for (const [id, node] of this.#nodes) {
      if (node.isLeaving) this.#removeNode(id, node);
      node.y.rest(node.goal);
      node.r.rest(node.size);
      node.dark = Number(node.isDark);
    }
    for (const { y, reach, beat, at, isUp } of this.#receivers) {
      y.rest(at!.goal);
      reach.rest(Number(isUp));
      beat.rest(0);
    }
    this.#draw();
  }

  #removeNode(id: Entry['id'], { item }: Node): void {
    item.remove();
    this.#nodes.delete(id);
  }

  #run(): void {
    if (this.#frame) return;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame(this.#next);
  }

  readonly #next = (now: number): void => {
    const seconds = Math.min(.05, (now - this.#last) / 1000);
    this.#last = now;
    let motion = 0;
    for (let left = seconds; left > 0; left -= STEP) motion = this.#move(Math.min(STEP, left));
    const flying = this.#signals;
    this.#signals = [];
    for (const signal of flying) {
      if (signal.wait > 0) signal.wait -= seconds;
      else signal.progress += seconds / (signal.toPage ? .24 : .34);
      if (signal.progress >= 1) signal.arrive();
      else this.#signals.push(signal);
    }
    this.#draw();
    const goesOn = motion > .4 || this.#signals.length > 0;
    this.#frame = goesOn ? requestAnimationFrame(this.#next) : 0;
  };

  #move(seconds: number): number {
    let motion = 0;
    for (const [id, node] of this.#nodes) {
      motion += node.y.move(node.goal, 190, 21, seconds) +
        node.r.move(node.size, 260, 20, seconds);
      const missing = Number(node.isDark) - node.dark;
      node.dark += clamp(missing, -3 * seconds, 6 * seconds);
      motion += Math.abs(Number(node.isDark) - node.dark);
      if (node.isLeaving && node.r.value < .4) this.#removeNode(id, node);
    }
    for (const { y, reach, beat, at, isUp } of this.#receivers) {
      motion += y.move(at!.goal, 150, 17, seconds) + beat.move(0, 260, 13, seconds) * 10 +
        reach.move(Number(isUp), isUp ? 60 : 130, isUp ? 12 : 22, seconds) * 40;
    }
    return motion;
  }

  #draw(): void {
    this.#drawLog();
    for (const receiver of this.#receivers) this.#drawReceiver(receiver);
    this.#drops.innerHTML = this.#signals.map((signal) => this.#drop(signal)).join('');
  }

  #drawLog(): void {
    const { logX, top, commitR, half } = this.#layout;
    let pale = '';
    let dark = '';
    let previous: { body: Body; dark: number } | undefined;
    for (const node of [...this.#nodes.values()].sort((a, b) => a.y.value - b.y.value)) {
      const y = node.y.value;
      const body: Body = { x: logX, y, r: Math.max(0, node.r.value) };
      const before = previous?.body;
      const isJoined = before && before.r > 2 && body.r > 2 && y - before.y > before.r + body.r + 1;
      const arm = isJoined ? bridge(before, body, Math.min(half, before.r * .5, body.r * .5)) : '';
      pale += disc(body);
      if (arm) pale += `<path d="${arm}"/>`;
      if (node.dark > .01) dark += `<g opacity="${node.dark.toFixed(2)}">${disc(body)}</g>`;
      const both = Math.min(previous?.dark ?? 0, node.dark);
      if (arm && previous!.dark > .01) {
        dark += `<path opacity="${both.toFixed(2)}" d="${arm}"/>`;
      }
      node.item.style.transform = `translateY(${(y - top).toFixed(1)}px)`;
      node.item.style.opacity = clamp(node.r.value / commitR).toFixed(2);
      previous = { body, dark: node.dark };
    }
    this.#pale.innerHTML = pale;
    this.#dark.innerHTML = dark;
  }

  #drawReceiver(receiver: Receiver): void {
    const { half, commitR, isSmall } = this.#layout;
    const { arm, pageArm, body, name } = receiver;
    const { from, to, bend, reach, line, length } = this.#armOf(receiver);
    const share = Math.max((from.r + 2) / length, reach);
    const isThere = share > .999;
    const [x, y] = line(share);
    // An arm that does not reach the log yet ends in a drop.
    const small = half + 1.6;
    const end = isThere ? to : { x, y, r: small + (commitR - small) * Math.max(0, share * 5 - 4) };
    const isLong = Math.hypot(end.x - from.x, end.y - from.y) > from.r + end.r + 3;
    let path = '';
    if (reach > .02 && isLong) {
      path = bridge(from, end, half, { bend: bend * share, phi: .5, near: 1.75 });
      if (!isThere) path += circle(end);
    }
    arm.setAttribute('d', path);
    set(body, { cx: from.x, cy: from.y, r: from.r });
    set(name, { x: from.x, y: from.y + (isSmall ? 5 : 6) });
    if (!pageArm) return;
    const [target, distance] = this.#pageEnd(from, reach);
    const wet = Math.max(0, reach * 12 - 11);
    const isOut = distance - from.r > 6;
    pageArm.setAttribute('d', isOut ? this.#spout(from, target, distance, wet) : '');
  }

  #armOf({ index, y, reach, beat }: Receiver): {
    from: Body;
    to: Body;
    bend: number;
    reach: number;
    line: Line;
    length: number;
  } {
    const { top, places, rowHeight, receiverX, receiverR, logX, commitR } = this.#layout;
    const from: Body = {
      x: receiverX,
      y: top + places * rowHeight * (2.5 - index) / 3,
      r: receiverR * (1 + beat.value * .07),
    };
    const to: Body = { x: logX, y: y.value, r: commitR };
    const bend = .24 * Math.tanh((to.y - from.y) / 90) + clamp(y.speed * -.0002, -.12, .12);
    const [line, length] = curve(from, to, bend);
    return { from, to, bend, reach: clamp(reach.value), line, length };
  }

  /** The end of the arm to the page, and its distance from the middle of the stream. */
  #pageEnd({ x, y, r }: Body, reach: number): [end: Body, distance: number] {
    const { isSmall, page } = this.#layout;
    const full = page - (isSmall ? y : x);
    const distance = r + (full - r) * reach;
    return [isSmall ? { x, y: y + distance, r: 0 } : { x: x + distance, y, r: 0 }, distance];
  }

  /** Where the arm touches the page it spreads, as a liquid does. Before that it is a drop. */
  #spout(from: Body, to: Body, distance: number, wet: number): string {
    const { half } = this.#layout;
    const [line] = curve(from, to);
    const start = from.r + Math.min(from.r * .75, (distance - from.r) * .6);
    const over = root(from, line, distance, start, half, .5, 1);
    const under = root(from, line, distance, start, half, .5, -1);
    for (let i = 1; i <= 14; i++) {
      const at = start + (distance - start) * i / 14;
      const [x, y, dx, dy] = line(at / distance);
      const wide = half + wet * 11 * Math.max(0, 1 - (distance - at) / 13) ** 3;
      over.push([x - dy * wide, y + dx * wide]);
      under.push([x + dy * wide, y - dx * wide]);
    }
    const drop = wet < 1 ? circle({ ...to, r: half + 1.6 * (1 - wet) }) : '';
    return outline([...over, ...under.reverse()]) + drop;
  }

  #drop({ receiver, toPage, progress }: Signal): string {
    const { isSmall } = this.#layout;
    const { from, line, length } = this.#armOf(receiver);
    let [x, y, dx, dy] = [from.x, from.y, isSmall ? 0 : 1, isSmall ? 1 : 0];
    if (toPage) {
      const [, distance] = this.#pageEnd(from, 1);
      const way = from.r + (distance - from.r) * progress;
      [x, y] = [x + dx * way, y + dy * way];
    } else {
      const share = Math.min(1, 1 - (1 - from.r / length) * progress);
      [x, y, dx, dy] = line(share);
      [dx, dy] = [-dx, -dy];
    }
    const size = Math.min(1, progress * 8, (1 - progress) * 8 + .25) * (isSmall ? .82 : 1);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${
      angle.toFixed(1)
    }) scale(${size.toFixed(2)})"><path d="${DROP}"/><circle r="5.6"/></g>`;
  }
}

/** A circle inside a path. */
function circle({ x, y, r }: Body): string {
  const [radius, across] = [r.toFixed(1), (r * 2).toFixed(1)];
  return `M${(x - r).toFixed(1)} ${
    y.toFixed(1)
  }a${radius} ${radius} 0 1 0 ${across} 0a${radius} ${radius} 0 1 0 -${across} 0Z`;
}

function set(element: Element, attributes: Readonly<Record<string, number>>): void {
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value.toFixed(1));
  }
}
