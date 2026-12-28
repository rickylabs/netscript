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

/** Everything that the app needs to draw a look. */
export interface AppLook {
  readonly theme: string;
  /** Can change with the page while the files of this look still load. */
  scheme: Scheme;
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
/** The page has changed to light or dark before the app was there. */
let schemeAtStart: Scheme | undefined;
let count = 0;
const drawing = new Map<number, () => void>();
let greet = (): void => {};
/** Commands for the editor wait until its file is there. */
export const editorReady: Promise<void> = new Promise((resolve) => greet = resolve);
let open = (): void => {};
/** Settles when the app has drawn the last look, as far as its files are there. */
let answer = new Promise<void>((resolve) => open = resolve);
export const appHasLook = (): Promise<void> => answer;

/** The document of the app, also while it still opens. Before that, the frame has an empty one. */
export const appPage = (): Document | null =>
  frame.contentDocument?.querySelector('#preview') ? frame.contentDocument : null;

const post = (message: object): void => frame.contentWindow?.postMessage(message, location.origin);

export function connectFrame(element: HTMLIFrameElement, events: FrameEvents): void {
  frame = element;
  const start = (): void => {
    if (isReady) return;
    isReady = true;
    void reveal.get().catch(() => {});
    if (latest) void showInApp(latest).then(appHasLook).then(open);
    else if (schemeAtStart) void send({ scheme: schemeAtStart }, true).then(open);
    else open();
  };
  addEventListener('message', (event) => {
    if (fromPreview(event, frame, 'ns-preview-ready')) start();
    if (fromPreview(event, frame, 'ns-preview-drawn')) drawnUpTo(event.data.id);
    // This says nothing about a look. The app answers each one also when a part of it is missing.
    if (fromPreview(event, frame, 'ns-preview-failed')) events.failed();
    if (!fromPreview(event, frame, EDITOR)) return;
    if (event.data.event === 'ready') greet();
    else events.editor(event.data);
  });
  // The app can be faster than this script. A document that just begins has no element yet.
  if (frame.contentDocument?.documentElement?.dataset.previewReady) start();
  post({ type: EDITOR, do: 'hello' });
}

function drawnUpTo(last: number): void {
  for (const [id, done] of drawing) {
    if (id > last) continue;
    drawing.delete(id);
    done();
  }
}

/** Send a look. Sizes and colors move to their next value, unless it stands still. */
function send(look: Partial<AppLook>, still = false): Promise<void> {
  const id = ++count;
  post({ type: 'ns-builder-state', state: look, id, still });
  return answer = new Promise((resolve) => drawing.set(id, resolve));
}

/** Send a look, and wait for the app, but not for ever. */
const draw = (look: Partial<AppLook>, still = false): Promise<void> =>
  Promise.race([
    send(look, still),
    new Promise<void>((resolve) => setTimeout(resolve, DRAWN_LIMIT_MS)),
  ]);

/** Light or dark in one moment with the page. It does not wait for a look that still loads. */
export async function showScheme(scheme: Scheme): Promise<void> {
  // The page says it once before it has the frame. The app opens in light or dark of the page.
  if (!frame) return;
  if (latest) latest.scheme = scheme;
  if (isReady) await draw({ scheme }, true);
  else schemeAtStart = scheme;
}

/** Show a look in the app. With a place, it opens there as a circle. */
export async function showInApp(look: AppLook, entrance?: Point): Promise<void> {
  latest = look;
  if (!isReady) return;
  // The app takes one look after the other. So a file that hangs stops this one, and not the next.
  const files = loadTheme(look.theme, look.fontIds);
  if (!entrance) {
    await files;
    return look === latest ? await draw(look, reveal.now?.isChanging()) : undefined;
  }
  const [{ openAsCircle, fontsLoaded, isOnScreen }] = await Promise.all([
    reveal.get().catch(() => ({ openAsCircle: undefined })),
    files,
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
