/** What is new opens as a circle: a change of the page, or elements inside a frame. */
import { calm } from './motion.ts';

/** The page does not wait longer than this for a font, or for the sheet that names it. */
const FONT_LIMIT_MS = 400;
const SHEET_LIMIT_MS = 4000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Point = readonly [x: number, y: number];

export interface CircleOptions {
  /** Where the circle starts, in pixels of what changes. */
  readonly at: Point;
  /** Only this element changes. The rest of the page goes on. */
  readonly within?: HTMLElement;
  readonly duration?: number;
}

const CURVE = 'cubic-bezier(.3,0,.1,1)';
const DURATION_MS = 640;
/** The name that `base.css` has for the element of a change. */
const PART = 'part';

/**
 * The page can open a change as a circle. A page that stands in a frame can not: a view transition
 * of a framed document crashes the tab in Chromium 159 when something in it fades at that moment.
 */
export function hasCircle(): boolean {
  return 'startViewTransition' in document && !calm.matches && globalThis.self === globalThis.top;
}

let current: ViewTransition | undefined;
let part: HTMLElement | undefined;

/** Name the element that changes, or none, and then the whole page changes. */
function setPart(element?: HTMLElement): void {
  part?.style.removeProperty('view-transition-name');
  part = element;
  part?.style.setProperty('view-transition-name', PART);
  document.documentElement.toggleAttribute('data-part-changes', Boolean(part));
}

/** Change this page, or a frame in it. The change can take a moment. */
export async function openAsCircle(
  change: () => unknown,
  { at, within, duration = DURATION_MS }: CircleOptions,
): Promise<void> {
  if (!hasCircle()) return void await change();
  setPart(within);
  const [x, y] = at;
  const end = farthest(at, within?.offsetWidth ?? innerWidth, within?.offsetHeight ?? innerHeight);
  const circle = (r: number) => `circle(${r}px at ${x}px ${y}px)`;
  const transition = document.startViewTransition(async () => {
    await change();
  });
  current = transition;
  void transition.finished.catch(() => {}).then(() => {
    if (current !== transition) return;
    current = undefined;
    setPart();
  });
  // A browser skips the transition in a hidden tab, and when another one starts. The change stays.
  await transition.ready.then(() => {
    document.documentElement.animate({ clipPath: [circle(0), circle(end)] }, {
      duration,
      easing: CURVE,
      pseudoElement: `::view-transition-new(${within ? PART : 'root'})`,
    });
  }, () => {});
}

/**
 * The pictures of a change lie over the page, so a press lands on the document. It ends the change
 * and goes to the control below, with the keys that open a link in a new tab.
 */
document.addEventListener('click', async (event) => {
  if (!current || event.target !== document.documentElement) return;
  const { finished } = current;
  current.skipTransition();
  // A second press that comes before the end has nothing to end any more.
  current = undefined;
  await finished.catch(() => {});
  if (!current) setPart();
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
