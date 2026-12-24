/**
 * The preview of a link. Pointing at the link asks for its page, and a strand shows that request:
 * its live point runs down between the words, and the section that comes back opens under the text.
 */
import { previewedLink, textAround } from './links.ts';
import { forgetAfterRequests, forgetAll, load, type LoadedPage, pageOf, release } from './load.ts';
import { type ReadSection, readSection, type Section } from './read.ts';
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
/** Free space at the edge of the window, and at the edge of the main part. */
const EDGE = 8;
const GAP = 4;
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

const NAME = 'ns-link-preview';
/** The text of a page never comes in here. It goes into the box as text. */
const TEMPLATE = `
<svg class="${NAME}__ink" aria-hidden="true"><path/><path/><path/></svg>
<div id="${NAME}"><a class="${NAME}__box" tabindex="-1"></a></div>
<svg class="${NAME}__live" aria-hidden="true"><circle/></svg>`;

/** The part of the window that a preview may cover, with the text of its link in it. */
export interface Area {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface PreviewOptions {
  /** Reads what the preview shows. The usual one shows the section with its first sentences. */
  readonly read?: ReadSection;
  /** Where the preview of a link in this text may be. The usual place is the main part. */
  readonly areaOf?: (text: Element) => Area;
  /** Gives the preview the look of the place that its link is in. */
  readonly dress?: (preview: HTMLElement, link: HTMLAnchorElement) => void;
}

export interface Previews {
  /** Close the preview that is open. */
  close(): void;
  /** Close it and show no other one. */
  stop(): void;
}

/** Start to show the previews. The pointer or the focus can be on a link already. */
export function startPreviews(options: PreviewOptions = {}): Previews {
  const start = { options };
  starts.push(start);
  followLatest();
  return {
    close: () => running?.start === start && running.preview.close(),
    stop: () => {
      starts = starts.filter((other) => other !== start);
      followLatest();
    },
  };
}

interface Start {
  readonly options: PreviewOptions;
}

/** A nested layout can have its own reader. The latest one counts until it stops. */
let starts: Start[] = [];
/** A word never gets two previews, so only one start runs. */
let running: { start: Start; preview: LinkPreview; listening: AbortController } | undefined;

function followLatest(): void {
  const start = starts.at(-1);
  if (start === running?.start) return;
  running?.listening.abort();
  running?.preview.remove();
  running = undefined;
  if (!start) return forgetAll();
  const listening = new AbortController();
  running = { start, listening, preview: new LinkPreview(start.options, listening.signal) };
}

/** Between the edges of the main part, and under a header that stays at the top. */
function mainArea(text: Element): Area {
  const { left, right } = (text.closest('main') ?? document.body).getBoundingClientRect();
  const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  return { left, top, right, bottom: Infinity };
}

class LinkPreview {
  readonly #options: PreviewOptions;
  readonly #root = document.createElement('div');
  readonly #box: HTMLAnchorElement;
  readonly #ink: SVGSVGElement;
  readonly #line: SVGPathElement;
  readonly #strandPath: SVGPathElement;
  readonly #body: SVGPathElement;
  readonly #live: SVGCircleElement;

  #link?: HTMLAnchorElement;
  /** The text that the link stands in. */
  #paragraph?: Element;
  /** The description that the link has without its preview. */
  #described: string | null = null;
  /** Where the link stood when its preview opened. */
  #linkLeft = 0;
  #linkTop = 0;
  /** Where the pointer was seen last. */
  #pointer?: { readonly x: number; readonly y: number };
  /** A link came under the pointer, and the preview of the keyboard stayed. */
  #isPassed = false;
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

  /** The link can leave the page while its preview is open. */
  readonly #changes = new MutationObserver(() => this.#check());

  constructor(options: PreviewOptions, signal: AbortSignal) {
    this.#options = options;
    this.#root.className = NAME;
    this.#root.hidden = true;
    this.#root.innerHTML = TEMPLATE;
    this.#box = this.#root.querySelector('a')!;
    this.#ink = this.#root.querySelector('svg')!;
    [this.#body, this.#line, this.#strandPath] = this.#root.querySelectorAll('path');
    this.#live = this.#root.querySelector('circle')!;
    document.body.append(this.#root);
    this.#listen(signal);
  }

  #listen(signal: AbortSignal): void {
    addEventListener('pointerover', (event) => {
      if (event.pointerType === 'touch' || !(event.target instanceof Element)) return;
      // A page that scrolls to the link of the keyboard moves other links under the pointer.
      this.#isPassed = !this.#moved(event) && this.#hasKeyboard();
      if (this.#isPassed) return;
      const link = previewedLink(event.target);
      if (link) return this.#touch(link, event);
      if (this.#root.contains(event.target)) return this.#stay();
      this.#leave(this.#isOnTheWay(event) ? CROSS_MS : LEAVE_MS);
    }, { signal });
    // A slow pointer keeps the preview as long as it comes nearer.
    addEventListener('pointermove', (event) => {
      if (this.#moved(event) && this.#isPassed) {
        this.#isPassed = false;
        const link = previewedLink(event.target);
        if (link) return this.#touch(link, event);
      }
      if (this.#phase !== 'open' || event.movementY * this.#side <= 0) return;
      if (this.#root.contains(event.target as Node) || previewedLink(event.target)) return;
      if (this.#isOnTheWay(event)) this.#leave(CROSS_MS);
    }, { passive: true, signal });
    document.documentElement.addEventListener('pointerleave', () => this.#leave(LEAVE_MS), {
      signal,
    });
    addEventListener('focusin', ({ target }) => {
      const link = previewedLink(target);
      if (link?.matches(':focus-visible')) this.#touch(link);
    }, { signal });
    addEventListener('focusout', ({ target, relatedTarget }) => {
      const isOurs = [this.#link, this.#next, this.#box].some((part) => part === target);
      if (isOurs && !this.#root.contains(relatedTarget as Node)) this.#leave(60);
    }, { signal });
    addEventListener('keydown', ({ key }) => key === 'Escape' && this.hide(), { signal });
    addEventListener('click', ({ target }) => {
      const isOurs = [this.#root, this.#link].some((part) => part?.contains(target as Node));
      if (!isOurs) this.hide();
    }, { signal });
    const check = () => this.#check();
    addEventListener('scroll', check, { capture: true, passive: true, signal });
    const size = new ResizeObserver(check);
    size.observe(document.body);
    signal.addEventListener('abort', () => size.disconnect());

    const close = () => this.close();
    addEventListener('resize', close, { signal });
    addEventListener('pagehide', close, { signal });
    // Another page is open now. The next preview asks again.
    const leavePage = () => {
      close();
      forgetAll();
    };
    globalThis.navigation?.addEventListener('currententrychange', ({ navigationType }) => {
      // A page that only writes its state into the address is still the same page.
      if (navigationType && navigationType !== 'replace') leavePage();
    }, { signal });
    addEventListener('pageshow', ({ persisted }) => persisted && leavePage(), { signal });
    document.addEventListener('fresh:submission', forgetAll, { signal });
    forgetAfterRequests(signal);

    const hovered = previewedLink(document.querySelector('a:hover'));
    const focused = previewedLink(document.querySelector('a:focus-visible'));
    this.#isPassed = Boolean(hovered && focused);
    const link = focused ?? hovered;
    if (link) this.#touch(link);
  }

  remove(): void {
    this.close();
    this.#root.remove();
  }

  /** The preview stands on the page. It closes when its link goes away or somewhere else. */
  #check(): void {
    if (!this.#link) return;
    const place = this.#link.getClientRects()[0];
    const moved = place && Math.hypot(
      place.left + scrollX - this.#linkLeft,
      place.top + scrollY - this.#linkTop,
    );
    if (!place || moved > 1) this.close();
  }

  /** Whether the pointer is somewhere else than before. The first time nobody knows. */
  #moved({ clientX: x, clientY: y }: PointerEvent): boolean {
    const last = this.#pointer;
    this.#pointer = { x, y };
    return last !== undefined && (x !== last.x || y !== last.y);
  }

  /** The keyboard is on the link of the preview, on the next one, or in the preview. */
  #hasKeyboard(): boolean {
    return [this.#link, this.#next, this.#box].some((part) => part?.matches(':focus-visible'));
  }

  /** The request starts with the first contact. The preview waits until the pointer rests. */
  #touch(link: HTMLAnchorElement, at?: PointerEvent): void {
    this.#stay();
    const answer = load(link);
    void answer.then(() => this.#release());
    const isOpen = this.#phase === 'open';
    if (isOpen && link === this.#link) return;
    this.#next = link;
    this.#timer = setTimeout(() => this.#show(link, answer, at), isOpen ? SWITCH_MS : REST_MS);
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

  /** A page that does not say how long it is fresh is for the open preview and the next one. */
  #release(next = this.#next): void {
    release(this.#link, next);
  }

  #leave(after: number): void {
    // The keyboard goes first: to its link the page scrolls, and that moves it under the pointer.
    if (this.#next?.matches(':focus-visible')) return;
    this.#stay();
    this.#release();
    // With the keyboard on its link or in it the preview is open, wherever the pointer goes.
    const hasFocus = [this.#link, this.#box].some((part) => part?.matches(':focus-visible'));
    if (this.#phase !== 'open' || hasFocus) return;
    const timer = this.#timer = setTimeout(() => {
      // On a busy page the time is over before the page hears of the pointer. The next frame knows.
      requestAnimationFrame(() => timer === this.#timer && this.hide());
    }, after);
  }

  async #show(
    link: HTMLAnchorElement,
    answer: Promise<LoadedPage | undefined>,
    at?: PointerEvent,
  ): Promise<void> {
    this.#next = undefined;
    const paragraph = textAround(link);
    const rows = [...link.getClientRects()];
    if (rows.length === 0) return;
    const read = this.#options.read ?? readSection;
    const known = pageOf(link);
    const section = known && read(known.page, link);
    if (known && !section) return this.hide();
    // In the same paragraph the strand goes on to the next word.
    const goesOn = this.#phase !== 'closed' && paragraph === this.#paragraph;
    if (!goesOn) this.#close(link);
    this.#forget();
    this.#link = link;
    this.#described = link.getAttribute('aria-describedby');
    this.#paragraph = paragraph;
    this.#linkLeft = rows[0].left + scrollX;
    this.#linkTop = rows[0].top + scrollY;
    this.#lines = linesOf(paragraph);
    this.#root.hidden = false;
    this.#toCorner();
    copyLink(link, this.#box);
    this.#options.dress?.(this.#root, link);
    this.#radius = parseFloat(getComputedStyle(this.#box).borderTopLeftRadius) || 0;
    this.#changes.observe(document.body, { childList: true, subtree: true });
    this.#live.toggleAttribute('data-on', true);

    const content = section && this.#fill(section, known.took);
    const row = rows.find(({ top, bottom }) => at && at.clientY >= top && at.clientY <= bottom);
    this.#growFrom(row ?? rows[0], at?.clientX, goesOn, content?.offsetHeight ?? USUAL_HEIGHT);
    this.#phase = 'open';
    if (content) this.#open(content);
    this.#run();
    if (content) return;

    const page = await answer;
    if (link !== this.#link || this.#phase !== 'open') return;
    const late = page && read(page.page, link);
    if (!late) return this.hide();
    this.#open(this.#fill(late, page.took));
    this.#run();
  }

  /** All places count from the corner of the page. A body with a margin can start elsewhere. */
  #toCorner(): void {
    this.#root.style.translate = '';
    const { left, top } = this.#root.getBoundingClientRect();
    const [x, y] = [left + scrollX, top + scrollY].map((part) => -Math.round(part));
    if (x || y) this.#root.style.translate = `${x}px ${y}px`;
  }

  /** Put the section into the box. It has its size, and nobody sees it yet. */
  #fill(section: Section, took: number): HTMLElement {
    const content = contentOf(section, took);
    this.#box.append(content);
    const isNarrow = document.documentElement.clientWidth < NARROW;
    const beside = this.#textLeft() - (isNarrow ? EDGE : this.#area().left + GAP);
    const pad = Math.max(LEAST_PAD, isNarrow ? beside : Math.min(PAD, beside));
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
    return {
      left: Math.max(EDGE, this.#textLeft() - pad),
      right: Math.min(clientWidth - EDGE, this.#area().right + pad),
    };
  }

  #area(): Area {
    return (this.#options.areaOf ?? mainArea)(this.#paragraph!);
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
    const area = this.#area();
    const below = Math.min(innerHeight, area.bottom) - (end - scrollY) - DROP - EDGE;
    const above = start - scrollY - DROP - area.top;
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
    const dot = content.querySelector<HTMLElement>(`.${NAME}__state i`)!;
    this.#rest = [
      left + dot.offsetLeft + dot.offsetWidth / 2,
      this.#side * (top + dot.offsetTop + dot.offsetHeight / 2),
    ];
    this.#link!.setAttribute('aria-describedby', [this.#described, NAME].filter(Boolean).join(' '));
    this.#ready = true;
    content.toggleAttribute('data-in', true);
  }

  /** The link has its own description again. */
  #undescribe(): void {
    if (this.#described) this.#link?.setAttribute('aria-describedby', this.#described);
    else this.#link?.removeAttribute('aria-describedby');
  }

  /** The preview of the link before goes away. */
  #forget(): void {
    this.#undescribe();
    this.#ready = false;
    for (const old of this.#box.children) {
      old.setAttribute('aria-hidden', 'true');
      old.removeAttribute('data-in');
      old.toggleAttribute('data-out', true);
      setTimeout(() => old.remove(), 160);
    }
  }

  hide(): void {
    this.#stay();
    if (this.#phase === 'closed') return;
    this.#undescribe();
    this.#phase = 'closing';
    for (const content of this.#box.children) content.removeAttribute('data-in');
    this.#live.removeAttribute('data-on');
    this.#run();
  }

  /** Away at once, and the link that waits does not open either. */
  close(): void {
    this.#stay();
    this.#close();
  }

  /** The end of the way back. The pointer can be on the next link already. */
  #close(next = this.#next): void {
    if (this.#phase === 'closed') return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#phase = 'closed';
    this.#undescribe();
    this.#changes.disconnect();
    this.#link = this.#paragraph = undefined;
    this.#release(next);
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
        radius: this.#radius,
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
    const round = Math.min(this.#radius, height / 2);
    this.#box.style.clipPath = `inset(${cuts.map((cut) => `${cut}px`).join(' ')} round ${round}px)`;

    // The live point never runs ahead of the body that opens around it.
    const isInside = this.#carried >= 1 && right - left >= 18;
    const pointX = isInside ? clamp(this.#pointX.now, left + 9, right - 9) : this.#pointX.now;
    this.#live.setAttribute('cx', pointX.toFixed(2));
    this.#live.setAttribute('cy', (this.#side * this.#pointY.now).toFixed(2));
    this.#live.setAttribute('r', (4.5 * Math.min(1, this.#carried * 5)).toFixed(1));
  }
}

/** A click in the preview does what a click on its link does. */
function copyLink(link: HTMLAnchorElement, box: HTMLAnchorElement): void {
  box.href = link.href;
  box.rel = link.rel;
  for (const name of ['f-client-nav', 'f-partial', 'f-no-scroll']) {
    const value = link.closest(`[${name}]`)?.getAttribute(name);
    if (value === null || value === undefined) box.removeAttribute(name);
    else box.setAttribute(name, value);
  }
}

/** The section as the preview shows it, and how long its page took. */
function contentOf({ place = '', title, code, text }: Section, took: number): HTMLElement {
  const content = element('div', 'in');
  const state = element('span', 'state', element('i'), readyIn(took));
  state.setAttribute('aria-hidden', 'true');
  content.append(
    element('p', 'place', element('span', '', place), state),
    element('p', 'title', title),
  );
  if (code) {
    const lines = code.flatMap((line, index) => [
      index > 0 ? '\n' : '',
      ...line.map(([text, className]) => {
        if (!className) return text;
        const piece = element('i', '', text);
        piece.className = className;
        return piece;
      }),
    ]);
    const block = element('pre', 'code', element('code', '', ...lines));
    block.setAttribute('aria-hidden', 'true');
    content.append(block);
  }
  if (text) {
    const pieces = typeof text === 'string' ? [text] : text.map(({ text, isCode }) => {
      // A name stays on one line, unless it is as long as one.
      return isCode ? element('code', text.length < 44 ? 'name' : '', text) : text;
    });
    content.append(element('p', 'text', ...pieces));
  }
  return content;
}

const readyIn = (took: number) => `Ready in ${Math.max(1, Math.round(took))} ms`;

function element(tag: string, part = '', ...children: (string | Node)[]): HTMLElement {
  const made = document.createElement(tag);
  if (part) made.className = `${NAME}__${part}`;
  made.append(...children);
  return made;
}
