/** What is new opens as a circle: a change of the page or of a frame, or elements inside a frame. */
import { calm } from './motion.ts';

/** The page does not wait longer than this for a font, or for the sheet that names it. */
const FONT_LIMIT_MS = 400;
const SHEET_LIMIT_MS = 4000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Point = readonly [x: number, y: number];

export interface CircleOptions {
  /** Where the circle starts, in pixels of the window of the document. */
  readonly at: Point;
  /** The document that changes: this one, or the one of a frame. */
  readonly page?: Document;
  readonly duration?: number;
}

const CURVE = 'cubic-bezier(.3,0,.1,1)';
const DURATION_MS = 640;

/** The rules of a frame while it changes. Its two pictures do not fade, and nothing else does. */
const FRAME_RULES = `
::view-transition-group(root), ::view-transition-old(root), ::view-transition-new(root) {
  animation: none;
  mix-blend-mode: normal;
}
*, ::before, ::after { transition: none !important; }`;

interface Change {
  readonly page: Document;
  readonly transition: ViewTransition;
  /** Let the rest of a frame move again. */
  readonly goOn?: () => void;
  circle?: Animation;
}

/** The change that opens now. There is one at a time, on the page and in all of its frames. */
let current: Change | undefined;

/** A change opens now. What changes meanwhile stands still in its picture. */
export const isChanging = (): boolean => current !== undefined;

/**
 * This page can open a change as a circle. It does not when it stands in a frame itself: see
 * `holdStill` for the reason, and too much of this page moves for that.
 */
export function hasCircle(): boolean {
  return 'startViewTransition' in document && !calm.matches && globalThis.self === globalThis.top;
}

/**
 * Show the current change in full at once. Its circle ends before its transition does: Chromium
 * 158 and 159 crash the tab when a transition ends while a clip path of its picture still moves.
 */
function endChange(): void {
  current?.circle?.cancel();
  current?.transition.skipTransition();
  current?.goOn?.();
  current = undefined;
}

/**
 * Stop all other motion in a frame. Early versions of Chromium 159 crash the tab when a document
 * in a frame starts a view transition while something in it moves. Returns how to go on.
 */
function holdStill(page: Document): () => void {
  const style = page.createElement('style');
  style.textContent = FRAME_RULES;
  page.head.append(style);
  const waiting: Animation[] = [];
  for (const animation of page.getAnimations()) {
    if (animation.playState !== 'running') continue;
    // Only what has an end in time can finish. A spinner, or a mask that follows the scroll of
    // its element, waits and goes on.
    if (Number.isFinite(animation.effect!.getComputedTiming().endTime)) animation.finish();
    else {
      animation.pause();
      waiting.push(animation);
    }
  }
  return () => {
    style.remove();
    // The change can have taken an element away, and its animation with it.
    for (const animation of waiting) if (animation.playState === 'paused') animation.play();
  };
}

/** Change this page, or the one of a frame. The change can take a moment. */
export async function openAsCircle(
  change: () => unknown,
  { at: [x, y], page = document, duration = DURATION_MS }: CircleOptions,
): Promise<void> {
  const isPage = page === document;
  if (isPage ? !hasCircle() : !page.startViewTransition || calm.matches) {
    return void await change();
  }
  // The page has not taken its new picture yet, so what changes in a frame opens with the page.
  if (!isPage && current?.page === document && !current.circle) return void await change();
  endChange();
  const goOn = isPage ? undefined : holdStill(page);
  const { innerWidth, innerHeight } = page.defaultView!;
  const end = farthest([x, y], innerWidth, innerHeight);
  const circle = (r: number) => `circle(${r}px at ${x}px ${y}px)`;
  const transition = page.startViewTransition(async () => {
    await change();
  });
  const opening: Change = current = { page, transition, goOn };
  void transition.finished.catch(() => {}).then(() => {
    if (current !== opening) return;
    goOn?.();
    current = undefined;
  });
  // A browser skips the transition in a hidden tab, and when another one starts. The change stays.
  await transition.ready.then(() => {
    if (current !== opening) return;
    opening.circle = page.documentElement.animate({ clipPath: [circle(0), circle(end)] }, {
      duration,
      easing: CURVE,
      pseudoElement: '::view-transition-new(root)',
    });
  }, () => {});
}

/**
 * The pictures of a change lie over the page, so a press lands on the document. It ends the change
 * and goes to the control below, with the keys that open a link in a new tab.
 */
document.addEventListener('click', async (event) => {
  if (current?.page !== document || event.target !== document.documentElement) return;
  const { finished } = current.transition;
  endChange();
  await finished.catch(() => {});
  const { clientX, clientY, ctrlKey, metaKey, shiftKey, altKey } = event;
  document.elementFromPoint(clientX, clientY)?.closest('a, button, summary')?.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: globalThis.window,
      clientX,
      clientY,
      ctrlKey,
      metaKey,
      shiftKey,
      altKey,
    }),
  );
});

/** Open elements of a frame as one circle, from a place in the window of the frame. */
export function openElements(elements: readonly Element[], [x, y]: Point): void {
  if (calm.matches) return;
  // A frame that changes as a whole shows them at once.
  if (elements.some(({ ownerDocument }) => ownerDocument === current?.page)) return;
  for (const element of elements) {
    const { innerWidth, innerHeight } = element.ownerDocument.defaultView!;
    const { left, top, width, height } = element.getBoundingClientRect();
    // Shares of the element stay right when it has a zoom of its own.
    const place = `${percent(x - left, width)} ${percent(y - top, height)}`;
    const end = farthest([x, y], innerWidth, innerHeight);
    const r = percent(end, Math.hypot(width, height) / Math.SQRT2);
    element.animate({ clipPath: [`circle(0% at ${place})`, `circle(${r} at ${place})`] }, {
      duration: DURATION_MS,
      easing: CURVE,
    });
  }
}

/** The way from a point to the corner of a box that is farthest from it. */
function farthest([x, y]: Point, width: number, height: number): number {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}

function percent(part: number, whole: number): string {
  return `${part / whole * 100}%`;
}

/** A browser does not draw a frame outside of the window, so a change there has no motion. */
export function isOnScreen(frame: Element): boolean {
  const { top, bottom } = frame.getBoundingClientRect();
  return bottom >= 0 && top <= innerHeight;
}

/** A theme can bring its own font. The document asks for it when a text needs it. */
export async function fontsLoaded(page: Document): Promise<void> {
  page.documentElement.getBoundingClientRect();
  await Promise.race([page.fonts.ready, wait(FONT_LIMIT_MS)]);
}

/** A sheet that loads is there, or it has failed. The page goes on in both cases. */
export async function sheetSettled(link: HTMLLinkElement): Promise<void> {
  const events = ['load', 'error'].map((type) =>
    new Promise((resolve) => link.addEventListener(type, resolve, { once: true }))
  );
  await Promise.race([...events, wait(SHEET_LIMIT_MS)]);
}
