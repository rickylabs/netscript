/** A change of a whole document: the new picture opens as a circle from the place of the click. */
import { calm } from './motion.ts';

/** The page does not wait longer than this for a font, or for the sheet that names it. */
const FONT_LIMIT_MS = 400;
const SHEET_LIMIT_MS = 4000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface CircleOptions {
  /** Where the circle starts, in pixels of the window of the document. */
  readonly at: readonly [x: number, y: number];
  readonly duration?: number;
}

/** Change `page`, which is this document or the one of a frame. The change can take a moment. */
export async function openAsCircle(
  page: Document,
  change: () => unknown,
  { at: [x, y], duration = 640 }: CircleOptions,
): Promise<void> {
  if (!page.startViewTransition || calm.matches) return void await change();
  const { innerWidth, innerHeight } = page.defaultView!;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const circle = (r: number) => `circle(${r}px at ${x}px ${y}px)`;
  const { ready } = page.startViewTransition(async () => {
    await change();
  });
  // A browser skips the transition in a hidden tab, and when another one starts. The change stays.
  await ready.then(() => {
    page.documentElement.animate({ clipPath: [circle(0), circle(end)] }, {
      duration,
      easing: 'cubic-bezier(.3,0,.1,1)',
      pseudoElement: '::view-transition-new(root)',
    });
  }, () => {});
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
