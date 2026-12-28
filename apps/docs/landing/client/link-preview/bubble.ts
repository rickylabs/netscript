/**
 * The look of the previews on this page. A strand shows the request: its live point runs down
 * between the words, and the section that comes back opens under the text.
 */
import type { Frame, LoadedSection, Look, Side, View } from '@registry/lib/link-preview/preview.ts';
import { Spring } from './spring.ts';
import {
  hangingBody,
  linesOf,
  lineThrough,
  lineUnder,
  type Point,
  POINTS,
  rootOf,
  strandAlong,
  type TextLine,
  wayBetween,
} from './strand.ts';

/** Half of the line under the word, and half of the strand. */
const LINE = 1.5;
const STRAND = 1;
/** The space between the paragraph and its preview. */
const DROP = 15;
/** Free space at the edge of the window. */
const EDGE = 8;
/** The side of the paragraph has to be known before the section. Most of them are not higher. */
const USUAL_HEIGHT = 280;
const LEAST_WIDTH = 520;
/** The space beside the text of the preview. */
const PAD = 28;
const LEAST_PAD = 16;
/** A narrow window gives its whole width to the preview. */
const NARROW = 600;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The header stays over the top of the window. */
const HEADER = 72;

const NAME = 'ns-link-preview';
const INK = `<svg class="${NAME}__ink" aria-hidden="true"><path/><path/><path/></svg>`;
const LIVE = `<svg class="${NAME}__live" aria-hidden="true"><circle/></svg>`;

export class Bubble implements Look {
  /** 1 hangs below the text, -1 stands above it. All shapes are drawn downwards and turned over. */
  side: Side = 1;
  readonly #root: HTMLElement;
  readonly #box: HTMLAnchorElement;
  readonly #ink: SVGSVGElement;
  readonly #line: SVGPathElement;
  readonly #strandPath: SVGPathElement;
  readonly #body: SVGPathElement;
  readonly #live: SVGCircleElement;

  #phase: 'closed' | 'open' | 'closing' = 'closed';
  /** Ends the way back. */
  #gone = () => {};
  /** The section is here. Until then a drop at the end of the strand waits for it. */
  #ready = false;
  #content?: HTMLElement;
  #frame = 0;
  #last = 0;
  #waited = 0;

  #text!: Element;
  #lines: TextLine[] = [];
  /** The strand, how much of it is there, and how far the live point is on it. */
  #strand: Point[] = [];
  #grown = 0;
  #carried = 0;
  /** On the way to another word: the strand and the line before it, and how far the change is. */
  #strandFrom: Point[] = [];
  #strandTo: Point[] = [];
  #lineFrom = { left: 0, right: 0, y: 0 };
  #turned = 1;
  /** The end of the strand, and the box that hangs there. */
  #end = { x: 0, y: 0 };
  #final = { left: 0, right: 0, height: 0 };
  #radius = 0;
  /** Where each text stands, so it stays there while it fades out. */
  readonly #places = new WeakMap<Element, { left: number; top: number }>();
  /** Where the live point comes to rest. */
  #rest?: Point;

  readonly #lineLeft = new Spring(30);
  readonly #lineRight = new Spring(30);
  readonly #lineY = new Spring(34);
  readonly #left = new Spring(21, .92);
  readonly #right = new Spring(21, .92);
  readonly #height = new Spring(19, .82);
  readonly #pointX = new Spring(22);
  readonly #pointY = new Spring(22);
  readonly #springs = [
    this.#lineLeft,
    this.#lineRight,
    this.#lineY,
    this.#left,
    this.#right,
    this.#height,
    this.#pointX,
    this.#pointY,
  ];

  constructor({ root, box }: Frame) {
    this.#root = root;
    this.#box = box;
    root.insertAdjacentHTML('afterbegin', INK);
    root.insertAdjacentHTML('beforeend', LIVE);
    this.#ink = root.querySelector('svg')!;
    [this.#body, this.#line, this.#strandPath] = root.querySelectorAll('path');
    this.#live = root.querySelector('circle')!;
  }

  wait({ link, text, pointer, goesOn, section }: View): void {
    this.#forget();
    this.#text = text;
    this.#lines = linesOf(text);
    this.#dress(link);
    this.#radius = parseFloat(getComputedStyle(this.#box).borderTopLeftRadius) || 0;
    this.#live.toggleAttribute('data-on', true);
    const content = section && this.#fill(section);
    // In the same text the strand goes on to the next word.
    this.#growFrom(rowOf(link, pointer), pointer, goesOn, content?.offsetHeight ?? USUAL_HEIGHT);
    this.#phase = 'open';
    if (!section) this.#run();
  }

  open(section: LoadedSection): void {
    this.#spread(this.#content ?? this.#fill(section));
    this.#run();
  }

  hide(): Promise<void> | void {
    this.#phase = 'closing';
    for (const content of this.#box.children) content.removeAttribute('data-in');
    this.#live.removeAttribute('data-on');
    if (calm.matches) return;
    this.#run();
    return new Promise((resolve) => this.#gone = resolve);
  }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#phase = 'closed';
    this.#live.removeAttribute('data-on');
  }

  /** The preview has the colour of the text, and its own text has the other scheme. */
  #dress(link: HTMLAnchorElement): void {
    const style = getComputedStyle(link);
    const isLight = Number(style.color.match(/\d+/)?.[0]) > 128;
    this.#box.classList.toggle('paper', isLight);
    this.#box.classList.toggle('night', !isLight);
    this.#root.style.setProperty('--fill', style.color);
    this.#root.style.setProperty('--ground', style.getPropertyValue('--canvas'));
  }

  /** Put the section into the box. It has its size, and nobody sees it yet. */
  #fill({ content: parts, took }: LoadedSection): HTMLElement {
    const content = this.#content = document.createElement('div');
    content.className = `${NAME}__section`;
    content.append(...parts);
    const state = document.createElement('span');
    state.className = `${NAME}__state`;
    state.setAttribute('aria-hidden', 'true');
    state.append(document.createElement('i'), `Ready in ${Math.max(1, Math.round(took))} ms`);
    placeIn(content).append(state);
    this.#box.append(content);
    const isNarrow = document.documentElement.clientWidth < NARROW;
    const pad = isNarrow ? Math.max(LEAST_PAD, this.#textLeft() - EDGE) : PAD;
    content.style.setProperty('--pad', `${pad}px`);
    const { left, right } = this.#room(pad);
    if (isNarrow) content.style.width = `${right - left}px`;
    else {
      // A long line of code makes the preview wider, as far as the page allows it.
      const paragraph = Math.max(...this.#lines.map((line) => line.right)) + pad - left;
      const code = content.querySelector<HTMLElement>('pre code')?.offsetWidth ?? 0;
      const wanted = Math.max(clamp(paragraph, LEAST_WIDTH, 680), code + 2 * pad);
      content.style.width = `${Math.max(LEAST_WIDTH, Math.min(wanted, right - left))}px`;
    }
    return content;
  }

  #textLeft(): number {
    return Math.min(...this.#lines.map(({ left }) => left));
  }

  /** The text of the preview starts where the paragraph starts, and ends inside the page. */
  #room(pad: number): { left: number; right: number } {
    const { clientWidth } = document.documentElement;
    const page = this.#text.closest('.wrap')!.getBoundingClientRect();
    return {
      left: Math.max(EDGE, this.#textLeft() - pad),
      right: Math.min(clientWidth - EDGE, page.right + pad),
    };
  }

  /** Find the way of the strand from the word to the free side of its paragraph. */
  #growFrom(
    { left, right, top, bottom }: ReturnType<typeof rowOf>,
    pointer: View['pointer'],
    goesOn: boolean,
    height: number,
  ): void {
    const middle = (top + bottom) / 2;
    const under = this.#lines.filter((line) => line.top > middle);
    const over = this.#lines.filter((line) => line.bottom < middle).reverse()
      .map((line) => ({ ...line, top: -line.bottom, bottom: -line.top }));
    const end = Math.max(bottom, ...under.map((line) => line.bottom));
    const start = Math.min(top, ...over.map((line) => -line.bottom));
    // The preview stays on the ground of its chapter. On the next one it could be hard to see.
    const chapter = this.#text.closest('.band, section')!.getBoundingClientRect();
    const below = Math.min(innerHeight, chapter.bottom) - (end - scrollY) - DROP - EDGE;
    const above = start - scrollY - DROP - Math.max(HEADER, chapter.top);
    if (!goesOn) this.side = below < height && above > Math.min(height, below + 40) ? -1 : 1;

    const isBelow = this.side > 0;
    const between = isBelow ? under : over;
    const way = wayBetween(between, left, right, 6, document.documentElement.clientWidth - 6);
    const x = clamp(way[0] ?? (left + right) / 2, left + 2 * LINE, right - 2 * LINE);
    const y = isBelow ? bottom - LINE : -(top + LINE);
    const edge = (isBelow ? end : -start) + DROP;
    this.#strandTo = strandAlong([x, y], between, way, edge);
    this.#end = { x: this.#strandTo.at(-1)![0], y: edge };
    this.#ink.style.transform = isBelow ? '' : 'scaleY(-1)';

    if (goesOn) {
      this.#strandFrom = this.#strand;
      this.#lineFrom = {
        left: this.#lineLeft.now,
        right: this.#lineRight.now,
        y: this.#lineY.now,
      };
      this.#turned = this.#carried = 0;
      this.#grown = Math.max(this.#grown, .01);
    } else {
      const entry = clamp(pointer ? pointer.clientX + scrollX : x, left + LINE, right - LINE);
      this.#lineLeft.set(entry);
      this.#lineRight.set(entry);
      this.#lineY.set(y);
      this.#left.set(this.#end.x);
      this.#right.set(this.#end.x);
      this.#height.set(0);
      this.#pointX.set(x);
      this.#pointY.set(y);
      this.#strand = this.#strandTo;
      this.#grown = this.#carried = 0;
      this.#turned = 1;
    }
    this.#lineLeft.goal = left + LINE;
    this.#lineRight.goal = right - LINE;
    this.#lineY.goal = y;
    this.#waited = 0;
  }

  /** The strand can open into the box now. */
  #spread(content: HTMLElement): void {
    const { offsetWidth: width, offsetHeight: height } = content;
    const room = this.#room(parseFloat(content.style.getPropertyValue('--pad')));
    const left = Math.max(EDGE, Math.min(room.left, room.right - width));
    const top = this.side > 0 ? this.#end.y : -this.#end.y - height;
    // The text of a link before fades out where it stands.
    for (const old of this.#box.querySelectorAll<HTMLElement>('[data-out]')) {
      const place = this.#places.get(old);
      if (place) old.style.translate = `${place.left - left}px ${place.top - top}px`;
    }
    this.#places.set(content, { left, top });
    this.#final = { left, right: left + width, height };
    this.#box.style.width = `${width}px`;
    this.#box.style.height = `${height}px`;
    this.#box.style.transform = `translate(${left}px, ${top}px)`;
    const dot = content.querySelector<HTMLElement>(`.${NAME}__state i`)!;
    this.#rest = [
      left + dot.offsetLeft + dot.offsetWidth / 2,
      this.side * (top + dot.offsetTop + dot.offsetHeight / 2),
    ];
    this.#ready = true;
    content.toggleAttribute('data-in', true);
  }

  /** The preview of the link before goes away. */
  #forget(): void {
    this.#ready = false;
    this.#content = undefined;
    for (const old of this.#box.children) {
      old.setAttribute('aria-hidden', 'true');
      old.removeAttribute('data-in');
      old.toggleAttribute('data-out', true);
      setTimeout(() => old.remove(), 160);
    }
  }

  #run(): void {
    if (calm.matches) return this.#settle();
    if (this.#frame) return;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame((time) => this.#step(time));
  }

  /** Without motion the preview stands at its end at once. */
  #settle(): void {
    const { x } = this.#end;
    this.#strand = this.#strandTo;
    this.#grown = this.#turned = this.#carried = 1;
    this.#left.goal = this.#ready ? this.#final.left : x - 7;
    this.#right.goal = this.#ready ? this.#final.right : x + 7;
    this.#height.goal = this.#ready ? this.#final.height : 14;
    for (const spring of this.#springs) spring.set(spring.goal);
    const [pointX, pointY] = this.#place();
    this.#pointX.set(pointX);
    this.#pointY.set(pointY);
    this.#draw();
  }

  /** Where the live point goes: down the strand, into the drop, and to its place in the preview. */
  #place(): Point {
    if (this.#carried < 1) return this.#strand[Math.round(this.#carried * (POINTS - 1))];
    if (this.#ready) return this.#rest!;
    return [this.#end.x, this.#end.y + Math.min(8, this.#height.now / 2)];
  }

  #step(time: number): void {
    const seconds = clamp((time - this.#last) / 1000, 0, .034);
    this.#last = time;
    this.#waited += seconds;
    if (this.#turned < 1) this.#turn(seconds);

    const isOpen = this.#phase === 'open';
    const speed = seconds / clamp((this.#end.y - this.#lineY.goal) / 620, .1, .22);
    if (isOpen) {
      this.#grown = Math.min(1, this.#grown + speed);
      this.#carried = Math.min(1, this.#carried + speed);
      if (this.#grown >= 1) this.#hang();
    } else {
      this.#left.goal = this.#right.goal = this.#strand.at(-1)![0];
      this.#height.goal = 0;
      if (this.#height.now < 4) this.#grown = Math.max(0, this.#grown - speed * 1.6);
      if (this.#grown <= 0) this.#lineLeft.goal = this.#lineRight.goal = this.#strand[0][0];
    }
    const [pointX, pointY] = this.#place();
    this.#pointX.goal = pointX;
    this.#pointY.goal = pointY;
    if (this.#carried < 1) {
      this.#pointX.set(pointX);
      this.#pointY.set(pointY);
    }

    let rests = true;
    for (let rest = seconds; rest > 0; rest -= .004) {
      rests = this.#springs.map((spring) => spring.step(Math.min(rest, .004))).every(Boolean);
    }
    this.#draw();
    if (!isOpen && this.#grown <= 0 && this.#lineRight.now - this.#lineLeft.now < 2) {
      this.#frame = 0;
      return this.#gone();
    }
    const isDone = rests && isOpen && this.#ready && this.#turned >= 1 && this.#carried >= 1;
    this.#frame = isDone ? 0 : requestAnimationFrame((next) => this.#step(next));
  }

  /** What hangs at the end of the strand: a drop that waits, or the box that spreads out of it. */
  #hang(): void {
    const { x } = this.#end;
    if (!this.#ready) {
      const beat = 1.2 * Math.sin(this.#waited * 7);
      this.#left.goal = x - 7 - beat;
      this.#right.goal = x + 7 + beat;
      this.#height.goal = 15 + beat;
      return;
    }
    const isDrop = this.#height.now < 34 && this.#right.now - this.#left.now < 60;
    this.#left.goal = isDrop ? x - 20 : this.#final.left;
    this.#right.goal = isDrop ? x + 20 : this.#final.right;
    // First it is round, then it spreads.
    this.#height.goal = isDrop ? 46 : this.#final.height;
  }

  /** The strand and the line go to the next word of the paragraph. */
  #turn(seconds: number): void {
    this.#turned = Math.min(1, this.#turned + seconds / .26);
    const t = 1 - (1 - this.#turned) ** 3;
    this.#strand = this.#strandFrom.map(([x, y], index) => {
      const [toX, toY] = this.#strandTo[index];
      return [x + (toX - x) * t, y + (toY - y) * t];
    });
    const { left, right, y } = this.#lineFrom;
    const [toLeft, toRight, toY] = [this.#lineLeft, this.#lineRight, this.#lineY]
      .map(({ goal }) => goal);
    const move = (from: number, to: number, part: number) => from + (to - from) * part;
    this.#lineY.now = move(y, toY, t);
    if (Math.abs(toY - y) > 4) {
      // To another row the line goes as a point, so it never crosses out the words between.
      const [[start], [from], [to]] = [this.#strand[0], this.#strandFrom[0], this.#strandTo[0]];
      const [old, next] = [Math.max(0, 1 - 2.4 * t), Math.max(0, (t - .45) / .55)];
      this.#lineLeft.now = start - Math.max(0, from - left) * old - (to - toLeft) * next;
      this.#lineRight.now = start + Math.max(0, right - from) * old + (toRight - to) * next;
    } else {
      // In the same row the end that leads is faster than the other one.
      const [first, second] = [t ** .6, t ** 1.6];
      const goesLeft = toLeft < left;
      this.#lineLeft.now = move(left, toLeft, goesLeft ? first : second);
      this.#lineRight.now = move(right, toRight, goesLeft ? second : first);
    }
    for (const spring of [this.#lineLeft, this.#lineRight, this.#lineY]) spring.speed = 0;
  }

  #draw(): void {
    const strand = this.#strand;
    const grown = this.#grown;
    const from = this.#lineLeft.now;
    const to = Math.max(from + .01, this.#lineRight.now);
    const root = rootOf(strand, from, to, STRAND, Math.min(1, grown * 5));
    this.#line.setAttribute('d', lineUnder(from, to, this.#lineY.now, LINE) + root);
    const count = Math.max(2, Math.round(grown * (POINTS - 1)) + 1);
    this.#strandPath.setAttribute('d', grown > .02 ? lineThrough(strand.slice(0, count)) : '');

    // The body hangs on the end of the strand, wherever that is. A small one is round: it is
    // never thinner than a drop and, on its way back, never wider.
    const x = strand.at(-1)![0];
    const height = Math.max(0, this.#height.now);
    const least = Math.min(height * .48, 9);
    const most = this.#phase === 'closing' ? height * 1.1 + 4 : Infinity;
    const left = clamp(this.#left.now, x - most, x - least);
    const right = clamp(this.#right.now, x + least, x + most);
    const sag = clamp(this.#height.speed * .012, -7, 14) * clamp((right - left) / 200, 0, 1);
    this.#body.setAttribute(
      'd',
      height < 3 ? '' : hangingBody({
        left,
        right,
        top: this.#end.y,
        height,
        x: clamp(x, left + 1, right - 1),
        radius: this.#radius,
        strand: STRAND,
        sag,
      }),
    );

    // The content is visible where the body is.
    const cutEnd = Math.max(0, this.#final.height - height);
    const cuts = [
      this.side > 0 ? 0 : cutEnd,
      Math.max(0, this.#final.right - right),
      this.side > 0 ? cutEnd : 0,
      Math.max(0, left - this.#final.left),
    ];
    const round = Math.min(this.#radius, height / 2);
    this.#box.style.clipPath = `inset(${cuts.map((cut) => `${cut}px`).join(' ')} round ${round}px)`;

    // The live point never runs ahead of the body that opens around it.
    const isInside = this.#carried >= 1 && right - left >= 18;
    const pointX = isInside ? clamp(this.#pointX.now, left + 9, right - 9) : this.#pointX.now;
    this.#live.setAttribute('cx', pointX.toFixed(2));
    this.#live.setAttribute('cy', (this.side * this.#pointY.now).toFixed(2));
    this.#live.setAttribute('r', (4.5 * Math.min(1, this.#carried * 5)).toFixed(1));
  }
}

/** The line of the link with the pointer on it, in the coordinates of the page. */
function rowOf(link: HTMLAnchorElement, at: View['pointer']) {
  const rows = [...link.getClientRects()];
  const { left, right, top, bottom } =
    rows.find((row) => at && at.clientY >= row.top && at.clientY <= row.bottom) ?? rows[0];
  return {
    left: left + scrollX,
    right: right + scrollX,
    top: top + scrollY,
    bottom: bottom + scrollY,
  };
}

/** The place of the section, with room for the time beside it. */
function placeIn(content: HTMLElement): HTMLElement {
  const known = content.querySelector<HTMLElement>(`.${NAME}__place`);
  if (known) return known;
  const place = document.createElement('p');
  place.className = `${NAME}__place`;
  content.prepend(place);
  return place;
}
