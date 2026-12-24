/**
 * The preview of a link to the documentation. Pointing at the link asks for its page, and a strand
 * shows that request: its live point runs down between the words, and the section that comes back
 * opens under the paragraph.
 */
import { onScheme } from '../../../client/theme.ts';
import { readText } from '../files.ts';
import { paintPieces } from '../paint.ts';
import { readSection, type Section } from './section.ts';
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
import { pageOf, warm } from './warm.ts';

/** The pointer rests this long before the preview opens, and before it goes to another link. */
const REST_MS = 110;
const SWITCH_MS = 80;
/** The preview closes after this time. On the way from the word into the preview there is more. */
const LEAVE_MS = 220;
const CROSS_MS = 600;
/** Half of the line under the word, and half of the strand. */
const LINE = 1.5;
const STRAND = 1;
/** The space between the paragraph and its preview. */
const DROP = 15;
const RADIUS = 20;
/** Free space at the edge of the window, and at the top under the header. */
const EDGE = 8;
const HEADER = 72;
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

const TEMPLATE = `
<svg class="lp__ink" aria-hidden="true"><path/><path/><path/></svg>
<div id="link-preview"><a class="lp__box" tabindex="-1"></a></div>
<svg class="lp__live" aria-hidden="true"><circle/></svg>`;

/** Start to show the previews. The pointer or the focus can be on a link already. */
export async function startPreviews(): Promise<void> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await readText('link-preview.css'));
  document.adoptedStyleSheets.push(sheet);
  new LinkPreview().listen();
}

class LinkPreview {
  readonly #root = document.createElement('div');
  readonly #box: HTMLAnchorElement;
  readonly #ink: SVGSVGElement;
  readonly #line: SVGPathElement;
  readonly #strandPath: SVGPathElement;
  readonly #body: SVGPathElement;
  readonly #live: SVGCircleElement;

  #link?: HTMLAnchorElement;
  #paragraph?: HTMLElement;
  /** Where the link stood when its preview opened. */
  #linkLeft = 0;
  #linkTop = 0;
  /** What happens next: a preview opens, goes to another link, or closes. */
  #timer?: ReturnType<typeof setTimeout>;
  /** The link that the timer opens. */
  #next?: HTMLAnchorElement;

  #phase: 'closed' | 'open' | 'closing' = 'closed';
  /** The section is here. Until then a drop at the end of the strand waits for it. */
  #ready = false;
  #frame = 0;
  #last = 0;
  #waited = 0;

  /** 1 hangs below the text, -1 stands above it. All shapes are drawn downwards and turned over. */
  #side: 1 | -1 = 1;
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

  constructor() {
    this.#root.className = 'lp';
    this.#root.hidden = true;
    this.#root.innerHTML = TEMPLATE;
    this.#box = this.#root.querySelector('a')!;
    this.#ink = this.#root.querySelector('svg')!;
    [this.#body, this.#line, this.#strandPath] = this.#root.querySelectorAll('path');
    this.#live = this.#root.querySelector('circle')!;
    document.body.append(this.#root);
  }

  listen(): void {
    addEventListener('pointerover', (event) => {
      if (event.pointerType === 'touch' || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a.docs');
      if (link) return this.#touch(link, event);
      if (this.#root.contains(event.target)) return this.#stay();
      this.#leave(this.#isOnTheWay(event) ? CROSS_MS : LEAVE_MS);
    });
    // A slow pointer keeps the preview as long as it comes nearer.
    addEventListener('pointermove', (event) => {
      if (this.#phase !== 'open' || event.movementY * this.#side <= 0) return;
      if (event.target instanceof Element && event.target.closest('a.docs, .lp')) return;
      if (this.#isOnTheWay(event)) this.#leave(CROSS_MS);
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => this.#leave(LEAVE_MS));
    addEventListener('focusin', ({ target }) => {
      const link = target instanceof Element && target.closest<HTMLAnchorElement>('a.docs');
      if (link && link.matches(':focus-visible')) this.#touch(link);
    });
    addEventListener('focusout', ({ target, relatedTarget }) => {
      const isOurs = [this.#link, this.#next, this.#box].some((part) => part === target);
      if (isOurs && !this.#root.contains(relatedTarget as Node)) this.#leave(60);
    });
    addEventListener('keydown', ({ key }) => key === 'Escape' && this.hide());
    addEventListener('click', ({ target }) => {
      const isOurs = [this.#root, this.#link].some((part) => part?.contains(target as Node));
      if (!isOurs) this.hide();
    });
    // The preview stands on the page. It closes when its link goes somewhere else.
    const check = () => {
      if (!this.#link) return;
      const place = this.#link.getClientRects()[0];
      if (
        !place ||
        Math.hypot(
            place.left + scrollX - this.#linkLeft,
            place.top + scrollY - this.#linkTop,
          ) > 1
      ) {
        this.#finish();
      }
    };
    addEventListener('scroll', check, { passive: true });
    new ResizeObserver(check).observe(document.body);
    addEventListener('resize', () => this.#finish());
    addEventListener('pagehide', () => this.#finish());
    onScheme(() => this.#finish());

    const link = document.querySelector<HTMLAnchorElement>('a.docs:is(:hover, :focus-visible)');
    if (link) this.#touch(link);
  }

  /** The request starts with the first contact. The preview waits until the pointer rests. */
  #touch(link: HTMLAnchorElement, at?: PointerEvent): void {
    this.#stay();
    void warm(link);
    const isOpen = this.#phase === 'open';
    if (isOpen && link === this.#link) return;
    this.#next = link;
    this.#timer = setTimeout(() => this.#show(link, at), isOpen ? SWITCH_MS : REST_MS);
  }

  /** Whether the pointer is on the paragraph or in the gap between it and the preview. */
  #isOnTheWay({ clientX, clientY }: PointerEvent): boolean {
    if (!this.#paragraph) return false;
    const { left, right, top, bottom } = this.#paragraph.getBoundingClientRect();
    return clientX > left - PAD && clientX < right + PAD &&
      clientY > top - DROP - 2 && clientY < bottom + DROP + 2;
  }

  /** Nothing happens until the pointer or the focus goes on. */
  #stay(): void {
    clearTimeout(this.#timer);
    this.#timer = this.#next = undefined;
  }

  #leave(after: number): void {
    // The keyboard goes first: to its link the page scrolls, and that moves it under the pointer.
    if (this.#next?.matches(':focus-visible')) return;
    this.#stay();
    // With the keyboard on its link or in it the preview is open, wherever the pointer goes.
    const hasFocus = [this.#link, this.#box].some((part) => part?.matches(':focus-visible'));
    if (this.#phase !== 'open' || hasFocus) return;
    const timer = this.#timer = setTimeout(() => {
      // On a busy page the time is over before the page hears of the pointer. The next frame knows.
      requestAnimationFrame(() => timer === this.#timer && this.hide());
    }, after);
  }

  async #show(link: HTMLAnchorElement, at?: PointerEvent): Promise<void> {
    const paragraph = link.closest('p');
    const rows = [...link.getClientRects()];
    if (!paragraph || rows.length === 0) return;
    const known = pageOf(link);
    const section = known && readSection(known.page, link.hash, link);
    if (known && !section) return this.hide();
    // In the same paragraph the strand goes on to the next word.
    const goesOn = this.#phase !== 'closed' && paragraph === this.#paragraph;
    if (!goesOn) this.#finish();
    this.#forget();
    this.#link = link;
    this.#paragraph = paragraph;
    this.#linkLeft = rows[0].left + scrollX;
    this.#linkTop = rows[0].top + scrollY;
    this.#lines = linesOf(paragraph);
    this.#root.hidden = false;
    this.#box.href = link.href;
    // The preview has the colour of the text, and its own text has the other scheme.
    const { color } = getComputedStyle(link);
    const isLight = Number(color.match(/\d+/)?.[0]) > 128;
    this.#box.className = `lp__box ${isLight ? 'paper' : 'night'}`;
    this.#root.style.setProperty('--fill', color);
    this.#root.style.setProperty(
      '--ground',
      getComputedStyle(paragraph).getPropertyValue('--canvas'),
    );
    this.#live.toggleAttribute('data-on', true);

    const content = section && this.#fill(section, known.took);
    const row = rows.find(({ top, bottom }) => at && at.clientY >= top && at.clientY <= bottom);
    this.#growFrom(row ?? rows[0], at?.clientX, goesOn, content?.offsetHeight ?? USUAL_HEIGHT);
    this.#phase = 'open';
    if (content) this.#open(content);
    this.#run();
    if (content) return;

    const page = await warm(link);
    if (link !== this.#link || this.#phase !== 'open') return;
    const late = page && readSection(page.page, link.hash, link);
    if (!late) return this.hide();
    this.#open(this.#fill(late, page.took));
    this.#run();
  }

  /** Put the section into the box. It has its size, and nobody sees it yet. */
  #fill(section: Section, took: number): HTMLElement {
    const content = contentOf(section, took);
    this.#box.append(content);
    const isNarrow = document.documentElement.clientWidth < NARROW;
    const pad = isNarrow ? Math.max(LEAST_PAD, this.#textLeft() - EDGE) : PAD;
    content.style.setProperty('--pad', `${pad}px`);
    const { left, right } = this.#room(pad);
    if (isNarrow) content.style.width = `${right - left}px`;
    else {
      // A long line of code makes the preview wider, as far as the page allows it.
      const paragraph = Math.max(...this.#lines.map((line) => line.right)) + pad - left;
      const code = content.querySelector('code')?.offsetWidth ?? 0;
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
    const page = this.#paragraph!.closest('.wrap')!.getBoundingClientRect();
    return {
      left: Math.max(EDGE, this.#textLeft() - pad),
      right: Math.min(clientWidth - EDGE, page.right + pad),
    };
  }

  /** Find the way of the strand from the word to the free side of its paragraph. */
  #growFrom(word: DOMRect, from: number | undefined, goesOn: boolean, height: number): void {
    const top = word.top + scrollY;
    const bottom = word.bottom + scrollY;
    const middle = (top + bottom) / 2;
    const under = this.#lines.filter((line) => line.top > middle);
    const over = this.#lines.filter((line) => line.bottom < middle).reverse()
      .map((line) => ({ ...line, top: -line.bottom, bottom: -line.top }));
    const end = Math.max(bottom, ...under.map((line) => line.bottom));
    const start = Math.min(top, ...over.map((line) => -line.bottom));
    // The preview stays on the ground of its chapter. On the next one it could be hard to see.
    const chapter = this.#paragraph!.closest('.band, section')!.getBoundingClientRect();
    const below = Math.min(innerHeight, chapter.bottom) - (end - scrollY) - DROP - EDGE;
    const above = start - scrollY - DROP - Math.max(HEADER, chapter.top);
    if (!goesOn) this.#side = below < height && above > Math.min(height, below + 40) ? -1 : 1;

    const isBelow = this.#side > 0;
    const between = isBelow ? under : over;
    const [left, right] = [word.left + scrollX, word.right + scrollX];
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
      const entry = clamp(from ?? x, left + LINE, right - LINE);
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
  #open(content: HTMLElement): void {
    const { offsetWidth: width, offsetHeight: height } = content;
    const room = this.#room(parseFloat(content.style.getPropertyValue('--pad')));
    const left = Math.max(EDGE, Math.min(room.left, room.right - width));
    const top = this.#side > 0 ? this.#end.y : -this.#end.y - height;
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
    const dot = content.querySelector<HTMLElement>('.lp__state i')!;
    this.#rest = [
      left + dot.offsetLeft + dot.offsetWidth / 2,
      this.#side * (top + dot.offsetTop + dot.offsetHeight / 2),
    ];
    this.#link!.setAttribute('aria-describedby', 'link-preview');
    this.#ready = true;
    content.toggleAttribute('data-in', true);
  }

  /** The preview of the link before goes away. */
  #forget(): void {
    this.#link?.removeAttribute('aria-describedby');
    this.#ready = false;
    for (const old of this.#box.children) {
      old.setAttribute('aria-hidden', 'true');
      old.toggleAttribute('data-out', true);
      setTimeout(() => old.remove(), 160);
    }
  }

  hide(): void {
    this.#stay();
    if (this.#phase === 'closed') return;
    this.#link?.removeAttribute('aria-describedby');
    this.#phase = 'closing';
    for (const content of this.#box.children) content.removeAttribute('data-in');
    this.#live.removeAttribute('data-on');
    this.#run();
  }

  /** Away at once, and the link that waits does not open either. */
  #finish(): void {
    this.#stay();
    this.#close();
  }

  /** The end of the way back. The pointer can be on the next link already. */
  #close(): void {
    if (this.#phase === 'closed') return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#phase = 'closed';
    this.#link?.removeAttribute('aria-describedby');
    this.#link = this.#paragraph = undefined;
    this.#root.hidden = true;
    this.#box.replaceChildren();
    this.#live.removeAttribute('data-on');
  }

  #run(): void {
    if (calm.matches) return this.#phase === 'open' ? this.#settle() : this.#close();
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
      return this.#close();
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
        radius: RADIUS,
        strand: STRAND,
        sag,
      }),
    );

    // The content is visible where the body is.
    const cutEnd = Math.max(0, this.#final.height - height);
    const cuts = [
      this.#side > 0 ? 0 : cutEnd,
      Math.max(0, this.#final.right - right),
      this.#side > 0 ? cutEnd : 0,
      Math.max(0, left - this.#final.left),
    ];
    const round = Math.min(RADIUS, height / 2);
    this.#box.style.clipPath = `inset(${cuts.map((cut) => `${cut}px`).join(' ')} round ${round}px)`;

    // The live point never runs ahead of the body that opens around it.
    const isInside = this.#carried >= 1 && right - left >= 18;
    const pointX = isInside ? clamp(this.#pointX.now, left + 9, right - 9) : this.#pointX.now;
    this.#live.setAttribute('cx', pointX.toFixed(2));
    this.#live.setAttribute('cy', (this.#side * this.#pointY.now).toFixed(2));
    this.#live.setAttribute('r', (4.5 * Math.min(1, this.#carried * 5)).toFixed(1));
  }
}

/** The section as the preview shows it, and how long its page took. */
function contentOf({ place, title, code, text }: Section, took: number): HTMLElement {
  const content = element('div', 'lp__in');
  const state = element('span', 'lp__state num', element('i'), readyIn(took));
  state.setAttribute('aria-hidden', 'true');
  content.append(
    element('p', 'lp__place', element('span', '', place), state),
    element('p', 'lp__title', title),
  );
  if (code) {
    const lines = code.flatMap((line, index) => [index > 0 ? '\n' : '', ...paintPieces(line)]);
    const block = element('pre', 'lp__code', element('code', '', ...lines));
    block.setAttribute('aria-hidden', 'true');
    content.append(block);
  }
  if (text) {
    const pieces = text.map(({ text, code }) => {
      // A name stays on one line, unless it is as long as one.
      return code ? element('code', text.length < 44 ? 'nb' : '', text) : text;
    });
    content.append(element('p', 'lp__text', ...pieces));
  }
  return content;
}

const readyIn = (took: number) => `Ready in ${Math.max(1, Math.round(took))} ms`;

function element(tag: string, className = '', ...children: (string | Node)[]): HTMLElement {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...children);
  return made;
}
