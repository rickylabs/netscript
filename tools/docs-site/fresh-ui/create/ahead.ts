/**
 * What loads before a visitor asks for it.
 *
 * One after the other, the files of the first change take more than a second. So they load together
 * when the page is quiet, or when a visitor comes near the front. A visitor who saves data gets
 * each file with the change that needs it.
 */
import { switchTheme } from '../builder-state.ts';
import { appPage, editorReady } from './app/frame.ts';
import { loadForms } from './files.ts';
import { shuffler } from './load.ts';
import { prepareLook } from './settle.ts';
import { facts, kept, type Look, look, type Settled, state } from './state.ts';

const savesData = (): boolean =>
  !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

/** The build writes the names of the scripts here, with everything that they import. */
const names = (): DOMStringMap =>
  document.querySelector<HTMLElement>('script[data-for-page]')!.dataset;

/** Load scripts in one trip, and run them. They do nothing until something imports them. */
function run(page: Document, scripts: string): void {
  for (const name of scripts.split(' ')) {
    const script = page.createElement('script');
    script.type = 'module';
    script.src = new URL(name, import.meta.url).href;
    page.head.append(script);
  }
}

/** Run something once, as soon as it is possible. */
function once(start: () => boolean): () => void {
  let isDone = false;
  return () => {
    if (!isDone) isDone = start();
  };
}

/** The theme function, the codec and Shuffle. */
export const loadForPage: () => void = once(() => {
  run(document, names().forPage!);
  return true;
});

/** The components of the app, and what changes them. */
export const loadForApp: () => void = once(() => {
  const page = appPage();
  if (page) run(page, names().forApp!);
  return !!page;
});

/** A look that stands still this long gets its next Shuffle. */
const STILL_MS = 300;

let isAhead = false;

/** Load what the first change needs, whatever it will be. */
export function loadAhead(): void {
  if (savesData()) return;
  loadForPage();
  loadForApp();
  // The look of a link comes first, and the next themes depend on it.
  if (isAhead || !document.documentElement.dataset.builderReady) return;
  isAhead = true;
  void loadForms();
  planShuffle();
  // A phone has no arrows for the next theme.
  if (document.querySelector<HTMLElement>('.mini')?.offsetWidth) loadNeighbor(1);
}

/** Run something when the browser has nothing else to do. */
const whenIdle = (start: () => void): void =>
  void ('requestIdleCallback' in globalThis ? requestIdleCallback(start) : setTimeout(start, 200));

/** Wait until the page, the app and the marks on it are there. */
export async function loadWhenQuiet(): Promise<void> {
  await editorReady;
  if (document.readyState === 'complete') whenIdle(loadAhead);
  else addEventListener('load', () => whenIdle(loadAhead), { once: true });
}

/** The next Shuffle, and what it started from: a look with its colors, and the locks. */
let plan: { readonly from: Settled; readonly locks: string; readonly next: Look } | undefined;
const locksNow = (): string => [...state.locks].join();

/** Another combination. The planned one, unless something has changed since then. */
export async function nextShuffle(): Promise<Look> {
  loadForPage();
  const { shuffledLook } = await shuffler.get();
  const now = look();
  if (plan?.from === state.settled && plan.from.look === now && plan.locks === locksNow()) {
    return plan.next;
  }
  const themes = facts.themes.map(({ id }) => id);
  // The files of the planned theme are there, so it stays the next one.
  const planned = plan && plan.next.theme !== now.theme ? [plan.next.theme] : themes;
  return shuffledLook(now, state.locks, kept, planned);
}

let planning: ReturnType<typeof setTimeout> | undefined;

/** Choose the next Shuffle and prepare it, once the look has stood still for a moment. */
export function planShuffle(): void {
  if (!isAhead) return;
  clearTimeout(planning);
  planning = setTimeout(() =>
    whenIdle(async () => {
      const [from, locks] = [state.settled, locksNow()];
      const next = await nextShuffle().catch(() => undefined);
      if (!next || from !== state.settled || locks !== locksNow()) return;
      plan = { from, locks, next };
      void prepareLook(next);
    }), STILL_MS);
}

/** The theme before or after this one. */
export function neighbor(by: 1 | -1): string {
  const { themes } = facts;
  const now = themes.findIndex(({ id }) => id === look().theme);
  return themes[(now + by + themes.length) % themes.length].id;
}

/** Load the theme that a press on an arrow brings. */
export function loadNeighbor(by: 1 | -1): void {
  if (!savesData()) void prepareLook(switchTheme(look(), neighbor(by), state.locks, kept));
}
