/** The app in its frame: the page sends it a look, and hears when the app has drawn it. */
import { calm } from '../../../../../apps/docs/landing/client/motion.ts';
import type { ThemeSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { fromPreview } from '../../preview-message.ts';
import type { Scheme } from '../facts.ts';
import { loadTheme } from '../files.ts';
import { reveal } from '../load.ts';
import { EDITOR, type FromEditor, type ToEditor } from './messages.ts';

/** A place in the window of the page. */
export type Point = readonly [x: number, y: number];
/** How a look comes into the app: as a circle from a place, or together with the whole page. */
export type Entrance = Point | 'with the page';

/** Everything that the app needs to draw a look. */
export interface AppLook {
  readonly theme: string;
  readonly scheme: Scheme;
  readonly icons: string;
  readonly settings: ThemeSettings;
  readonly brandCss: string;
  readonly fontIds?: readonly string[];
}

export interface FrameEvents {
  /** A file of the app did not load. */
  failed(): void;
  editor(message: FromEditor): void;
}

/** The page goes on after this time, also when the app does not answer. */
const DRAWN_LIMIT_MS = 4000;
const CIRCLE_MS = 440;

let frame: HTMLIFrameElement;
let isReady = false;
let latest: AppLook | undefined;
let count = 0;
const drawing = new Map<number, () => void>();
let greet = (): void => {};
/** Commands for the editor wait until its file is there. */
export const editorReady: Promise<void> = new Promise((resolve) => greet = resolve);
let answer = (): void => {};
/** The app is there, with the look that was the last one until then. */
const opened = new Promise<void>((resolve) => answer = resolve);

/** The document of the app, also while it still opens. Before that, the frame has an empty one. */
export const appPage = (): Document | null =>
  frame.contentDocument?.querySelector('#preview') ? frame.contentDocument : null;

const limit = () => new Promise<void>((resolve) => setTimeout(resolve, DRAWN_LIMIT_MS));

/** Wait for an app that still loads. */
export const appOpened = (): Promise<void> => Promise.race([opened, limit()]);

const post = (message: object): void => frame.contentWindow?.postMessage(message, location.origin);

export function connectFrame(element: HTMLIFrameElement, events: FrameEvents): void {
  frame = element;
  const start = async (): Promise<void> => {
    if (isReady) return;
    isReady = true;
    void reveal.get().catch(() => {});
    if (latest) await draw(latest);
    answer();
  };
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) void start();
    if (fromPreview(event, frame, 'ns-preview-drawn')) drawnUpTo(event.data.id);
    if (fromPreview(event, frame, 'ns-preview-failed')) {
      drawnUpTo(count);
      events.failed();
    }
    if (!fromPreview(event, frame, EDITOR)) return;
    if (event.data.event === 'ready') greet();
    else events.editor(event.data);
  });
  // The app can be faster than this script. A document that just begins has no element yet.
  if (frame.contentDocument?.documentElement?.dataset.previewReady) void start();
  post({ type: EDITOR, do: 'hello' });
}

function drawnUpTo(last: number): void {
  for (const [id, done] of drawing) {
    if (id > last) continue;
    drawing.delete(id);
    done();
  }
}

/** Send a look, and wait until the app has it. Sizes and colors move to their next value. */
async function draw(look: AppLook, still = false): Promise<void> {
  const id = ++count;
  const done = new Promise<void>((resolve) => drawing.set(id, resolve));
  post({ type: 'ns-builder-state', state: look, id, still });
  await Promise.race([done, limit()]);
}

/** Show a look in the app. */
export async function showInApp(look: AppLook, entrance?: Entrance): Promise<void> {
  latest = look;
  if (!isReady) return;
  if (!entrance || entrance === 'with the page') {
    return await draw(look, entrance !== undefined || reveal.now?.isChanging());
  }
  const [{ openAsCircle, fontsLoaded, isOnScreen }] = await Promise.all([
    reveal.get().catch(() => ({ openAsCircle: undefined })),
    // With its files in the cache, a look does not wait for the network while the app stands still.
    loadTheme(look.theme, look.fontIds),
  ]) as [Partial<typeof import('../../../../../apps/docs/landing/client/reveal.ts')>, void];
  if (look !== latest) return;
  if (!openAsCircle || calm.matches || !isOnScreen!(frame)) return await draw(look);
  const page = frame.contentDocument!;
  const { left, top, height } = frame.getBoundingClientRect();
  const at = [entrance[0] - left, Math.min(entrance[1] - top, height)] as const;
  await openAsCircle(async () => {
    await draw(look, true);
    await fontsLoaded!(page);
  }, { at, page, duration: CIRCLE_MS });
}

/** Tell the editor in the app. */
export async function tellEditor(message: ToEditor): Promise<void> {
  await editorReady;
  post({ type: EDITOR, ...message });
}

/** Move the focus into the app. */
export function focusApp(): void {
  frame.focus({ preventScroll: true });
  frame.contentWindow?.focus();
}

/** The lower edge of the app, in the middle. Changes without a control open from there. */
export function bottomOfApp(): Point {
  const { left, width, bottom } = frame.getBoundingClientRect();
  return [left + width / 2, bottom];
}
