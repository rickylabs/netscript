/**
 * The preview of a link: which link has one, when it opens and when it goes. How it looks and where
 * it stands is the work of its `Look`. `card.ts` has the usual one.
 */
import { contentOf } from './content.ts';
import { previewedLink, textAround } from './links.ts';
import { forgetAfterRequests, forgetAll, load, type LoadedPage, pageOf, release } from './load.ts';
import { type ReadSection, readSection } from './read.ts';

/** The pointer rests this long before the preview opens, and before it goes to another link. */
const REST_MS = 110;
const SWITCH_MS = 80;
/** The preview closes after this time. On the way from the word into the preview there is more. */
const LEAVE_MS = 220;
const CROSS_MS = 600;
/** This far around its text the pointer is still on the way. */
const WAY_X = 28;
const WAY_Y = 17;

const NAME = 'ns-link-preview';

export interface PreviewOptions {
  /** Reads what the preview shows. The usual one shows the section with its first sentences. */
  readonly read?: ReadSection;
}

export interface Previews {
  /** Close the preview that is open. */
  close(): void;
  /** Close it and show no other one. */
  stop(): void;
}

/** The elements of a preview. The text of a page is in there only as text. */
export interface Frame {
  /** The root is at the end of the page, and it is hidden without a preview. */
  readonly root: HTMLElement;
  /** What the reader points at and opens. It does what the link does. */
  readonly box: HTMLAnchorElement;
}

/** A section that can be shown. */
export interface LoadedSection {
  /** The place, when there is one, and the element with the title and the text or code. */
  readonly content: readonly HTMLElement[];
  /** How long its page took, in milliseconds. */
  readonly took: number;
}

/** The link that gets the preview. */
export interface View {
  readonly link: HTMLAnchorElement;
  /** The text that the link stands in. */
  readonly text: Element;
  /** The line of the link with the pointer on it, in the coordinates of the page. */
  readonly row: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
  readonly pointerX?: number;
  /** The preview was open for another link of the same text. */
  readonly goesOn: boolean;
  /** The section, when it is here already. */
  readonly section?: LoadedSection;
}

/** 1 is below the link, and -1 is above it. */
export type Side = 1 | -1;

/** Shows the preview. It puts the section into the box, and gives the box its place. */
export interface Look {
  /** The preview stays open while the pointer comes nearer to this side. */
  readonly side: Side;
  /** Another link gets the preview. Its section can still be on the way. */
  wait(view: View): void;
  /** The section of this link is here. */
  open(section: LoadedSection): void;
  /** The preview goes. With an answer it can take its time, and what comes next cuts it short. */
  hide(): Promise<unknown> | void;
  /** The preview is away at once. */
  close(): void;
}

export type MakeLook = (frame: Frame) => Look;

/** Start to show the previews. The pointer or the focus can be on a link already. */
export function startPreviews(look: MakeLook, options: PreviewOptions = {}): Previews {
  const start = { look, options };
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
  readonly look: MakeLook;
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
  running = { start, listening, preview: new LinkPreview(start, listening.signal) };
}

class LinkPreview {
  readonly #options: PreviewOptions;
  readonly #look: Look;
  readonly #root = document.createElement('div');
  readonly #box = document.createElement('a');

  #phase: 'closed' | 'waiting' | 'open' | 'closing' = 'closed';
  #link?: HTMLAnchorElement;
  /** The text that the link stands in. */
  #text?: Element;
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

  /** The link can leave the page while its preview is open. */
  readonly #changes = new MutationObserver(() => this.#check());

  constructor({ look, options }: Start, signal: AbortSignal) {
    this.#options = options;
    this.#root.className = this.#root.id = NAME;
    this.#root.hidden = true;
    this.#box.className = `${NAME}__box`;
    this.#box.tabIndex = -1;
    this.#root.append(this.#box);
    document.body.append(this.#root);
    this.#look = look({ root: this.#root, box: this.#box });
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
      if (!this.#isOpen || event.movementY * this.#look.side <= 0) return;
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

  get #isOpen(): boolean {
    return this.#phase === 'waiting' || this.#phase === 'open';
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
    if (this.#isOpen && link === this.#link) return;
    this.#next = link;
    this.#timer = setTimeout(
      () => this.#show(link, answer, at),
      this.#isOpen ? SWITCH_MS : REST_MS,
    );
  }

  /** Whether the pointer is on the text or in the gap between it and the preview. */
  #isOnTheWay({ clientX, clientY }: PointerEvent): boolean {
    if (!this.#text) return false;
    const { left, right, top, bottom } = this.#text.getBoundingClientRect();
    return clientX > left - WAY_X && clientX < right + WAY_X &&
      clientY > top - WAY_Y && clientY < bottom + WAY_Y;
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
    if (!this.#isOpen || hasFocus) return;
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
    const rows = [...link.getClientRects()];
    if (rows.length === 0) return;
    const known = pageOf(link);
    const section = known && this.#read(known, link);
    if (known && !section) return this.hide();
    const text = textAround(link);
    const goesOn = this.#phase !== 'closed' && text === this.#text;
    if (!goesOn) this.#close(link);
    this.#undescribe();
    this.#phase = 'waiting';
    this.#link = link;
    this.#text = text;
    this.#described = link.getAttribute('aria-describedby');
    this.#linkLeft = rows[0].left + scrollX;
    this.#linkTop = rows[0].top + scrollY;
    this.#root.hidden = false;
    copyLink(link, this.#box);
    this.#changes.observe(document.body, { childList: true, subtree: true });

    const { left, right, top, bottom } =
      rows.find((row) => at && at.clientY >= row.top && at.clientY <= row.bottom) ?? rows[0];
    this.#look.wait({
      link,
      text,
      row: {
        left: left + scrollX,
        right: right + scrollX,
        top: top + scrollY,
        bottom: bottom + scrollY,
      },
      pointerX: at?.pageX,
      goesOn,
      section,
    });
    if (section) return this.#open(section);

    const page = await answer;
    if (link !== this.#link || this.#phase !== 'waiting') return;
    const late = page && this.#read(page, link);
    if (late) this.#open(late);
    else this.hide();
  }

  #read({ page, took }: LoadedPage, link: HTMLAnchorElement): LoadedSection | undefined {
    const section = (this.#options.read ?? readSection)(page, link);
    return section && { content: contentOf(section), took };
  }

  #open(section: LoadedSection): void {
    this.#phase = 'open';
    this.#look.open(section);
    this.#link!.setAttribute('aria-describedby', [this.#described, NAME].filter(Boolean).join(' '));
  }

  /** The link has its own description again. */
  #undescribe(): void {
    if (this.#described) this.#link?.setAttribute('aria-describedby', this.#described);
    else this.#link?.removeAttribute('aria-describedby');
  }

  hide(): void {
    this.#stay();
    if (!this.#isOpen) return;
    this.#undescribe();
    this.#phase = 'closing';
    const motion = this.#look.hide();
    if (!motion) return this.#close();
    void motion.then(() => {
      if (this.#phase === 'closing') this.#close();
    });
  }

  /** Away at once, and the link that waits does not open either. */
  close(): void {
    this.#stay();
    this.#close();
  }

  /** The end of the way back. The pointer can be on the next link already. */
  #close(next = this.#next): void {
    if (this.#phase === 'closed') return;
    this.#phase = 'closed';
    this.#undescribe();
    this.#changes.disconnect();
    this.#link = this.#text = undefined;
    this.#release(next);
    this.#look.close();
    this.#root.hidden = true;
    this.#box.replaceChildren();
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
