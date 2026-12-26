/** What a visitor can do on the page. Each action changes the state and draws it again. */
import { calm } from '../../../../apps/docs/landing/client/motion.ts';
import { loadNeighbor, neighbor, nextShuffle } from './ahead.ts';
import { bottomOfApp, focusApp, type Point, tellEditor } from './app/frame.ts';
import type { PressedKey } from './app/messages.ts';
import type { Scheme } from './facts.ts';
import type { GroupName } from './groups.ts';
import { codec, type Lazy, list, wall } from './load.ts';
import { readLook, refresh } from './look.ts';
import {
  act,
  appScheme,
  failure,
  type FontSettings,
  look,
  type PartName,
  type SettingName,
  show,
  state,
  theme,
  type UseName,
} from './state.ts';

/** Below this width the list grows out of the front, over the lower part of the app. */
const PHONE = '(max-width: 979px)';
export const onPhone = (): boolean => matchMedia(PHONE).matches;
/** The page moves to a place, or stands there at once. */
export const travel = (): ScrollBehavior => calm.matches ? 'instant' : 'smooth';

/** The same time as in `page.css`, where the front of a link stays empty until its look is there. */
const OPEN_LIMIT_MS = 8000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const find = (selector: string): HTMLElement | null => document.querySelector(selector);
const afterDrawing = (run: () => void): void => void requestAnimationFrame(run);

/** The middle of a control. A new look opens from there. */
export function middleOf(control: Element): Point {
  const { left, top, width, height } = control.getBoundingClientRect();
  return [left + width / 2, top + height / 2];
}

/** Say something to a screen reader, then draw. */
function tell(said: string, from?: Point): void {
  state.said = said;
  void refresh(from);
}

/** The same for a whole new look. The front shows it together with the app. */
function change(said: string, from?: Point): Promise<void> {
  state.said = said;
  return refresh(from, true);
}

/* The look. */

/** Take a value. The values of one drag are one step for Undo. */
export function pick(name: string, value: string, dragged = false): void {
  act.set(name as SettingName, value, dragged);
  tell('');
}

export function takeFonts(fonts: FontSettings): void {
  act.fonts(fonts);
  tell('');
}

export async function nextTheme(by: 1 | -1, from: Point): Promise<void> {
  const id = neighbor(by);
  act.theme(id);
  await change(`Theme: ${theme(id).label}`, from);
  // Another press on the same arrow is the most likely next step.
  loadNeighbor(by);
}

export async function shuffle(from?: Point): Promise<void> {
  const before = state.history;
  const next = await nextShuffle().catch(() => undefined);
  if (!next) return tellFailure('Shuffle did not load.', () => void shuffle(from));
  // A change in the meantime counts more.
  if (state.history !== before) return;
  if (next === look()) return tell('Everything is locked, so nothing changed.');
  act.replace(next);
  await change(`New combination on ${theme().label}`, from ?? bottomOfApp());
}

export function step(by: 'undo' | 'redo'): void {
  if (!act.step(by)) return;
  const { past, future } = state.history;
  const left = (by === 'undo' ? past : future).length;
  // Another number each time, so a screen reader says it each time.
  void change(`${by === 'undo' ? 'Undone' : 'Redone'}, ${left} more`);
}

export function reset(): void {
  act.reset();
  tell('All settings are back to the theme');
}

export function toggleLock(name: string): void {
  act.lock(name as PartName);
  show();
}

/** Light or dark for the app alone. */
export function setAppScheme(scheme: Scheme, from: Point = bottomOfApp()): void {
  state.scheme = scheme;
  tell(`App: ${scheme}`, from);
}

/** Read a code, a link, JSON or a file. The result says why it cannot be read. */
export async function openLook(input: string | File, isFirst = false): Promise<Error | undefined> {
  try {
    const { look: next, json } = await readLook(input);
    state.json = json;
    show({ notice: undefined, unopened: undefined });
    if (isFirst) {
      act.start(next);
      // The page shows itself after this time in any case, so its controls work then too.
      await Promise.race([refresh(), wait(OPEN_LIMIT_MS)]);
    } else {
      act.replace(next);
      void change(`Opened: ${theme(next.theme).label}`);
    }
  } catch (error) {
    return error as Error;
  }
}

/* The list of settings. */

/** What opened the list gets the focus back. */
let opener: Element | null = null;

/** Load a part of the page when a visitor comes near its control, so it is there with the press. */
export const prepare = (part: Lazy<unknown>) => (): void => void part.get().catch(() => {});

/** The app and the list stand at the top of the page. */
function toApp(): void {
  if (scrollY > 0) scrollTo({ top: 0, behavior: travel() });
}

export async function openList(
  { group = state.group, row, focus }: {
    group?: GroupName;
    row?: string;
    /** Move the focus to the field for the search, or to the open row. */
    focus?: 'find' | 'row';
  } = {},
): Promise<void> {
  if (!state.side) {
    opener = document.activeElement;
    toApp();
  }
  show({ side: true, group, row, find: '' });
  if (!list.now) {
    if (!await list.get().catch(() => undefined)) {
      show({ side: false });
      return tellFailure('The settings did not load.', () => void openList({ group, row, focus }));
    }
    show();
  }
  if (onPhone()) void tellRoom();
  const target = { find: '.list__find input', row: `[data-row="${row}"]` };
  if (focus) afterDrawing(() => find(target[focus])?.focus({ preventScroll: onPhone() }));
}

/** On a phone the list covers the lower part of the app. */
async function tellRoom(): Promise<void> {
  const [app, side] = [find('.app')!, find('.side')!];
  await tellEditor({ do: 'room', height: app.offsetHeight - side.offsetHeight });
}

export function closeList(): void {
  show({ side: false, find: '' });
  focusFirst(opener);
}

/** The focus goes to the first one that can take it, or to the button of the list. */
function focusFirst(...stops: (Element | null)[]): void {
  const all = [...stops, ...document.querySelectorAll('.all')] as (HTMLElement | null)[];
  all.find((stop) => stop?.offsetWidth && stop !== document.body && !stop.closest('[inert]'))
    ?.focus({ preventScroll: true });
}

/** Where the focus was before it went into the app. */
let before: HTMLElement | null = null;

/** Show the choices of a setting at a part of the app that it changes. */
export function editInApp(setting: string): void {
  before = document.activeElement as HTMLElement;
  const keys = !!before?.matches(':focus-visible');
  if (onPhone()) show({ side: false });
  toApp();
  focusApp();
  void tellEditor({ do: 'edit', setting, keys });
}

export function closedInApp(): void {
  show({ inApp: undefined });
  // On a phone the list has closed, so the button that opened it takes the focus.
  if (before && document.activeElement?.tagName === 'IFRAME') focusFirst(before, opener);
  before = null;
}

/** Go down to the commands. */
export function toTake(event?: Event): void {
  event?.preventDefault();
  show({ side: false });
  const take = find('#take')!;
  take.scrollIntoView({ behavior: travel() });
  take.querySelector<HTMLElement>('[aria-pressed=true]')!.focus({ preventScroll: true });
}

/** Show how to use the theme in one place. JSON needs the module that writes it. */
export async function chooseUse(use: UseName): Promise<void> {
  if (use === 'json' && !await codec.get().catch(() => undefined)) {
    return tellFailure('The JSON did not load.', () => void chooseUse(use));
  }
  show({ use });
}

/* The app alone. */

export function setFull(full: boolean): void {
  show({ full, side: false });
  if (full) focusApp();
  else afterDrawing(() => find('[data-full-size]')?.focus());
}

/* The wall of themes. It rises out of the front, and sinks back into it. */

const CURVE = 'cubic-bezier(.3,0,.1,1)';
const HIDDEN = 'inset(100% 0 0)';
const OPEN = 'inset(0)';
/** The wall waits no longer than this for its first pictures. */
const PICTURES_LIMIT_MS = 110;
/** The app shows the theme behind the wall. After this time the wall sinks in any case. */
const THEME_LIMIT_MS = 1200;

let wallOpener: HTMLElement | null = null;
let place = 0;
let isSinking = false;
/** The wall is on the page, and waits for its pictures before it rises. */
let covered: Animation | undefined;

const move = (frames: string[], duration: number): Animation =>
  find('.wall')!.animate({ clipPath: frames }, { duration, easing: CURVE, fill: 'forwards' });

export async function openWall(text = '', problem = ''): Promise<void> {
  wallOpener = document.activeElement as HTMLElement;
  const module = await wall.get().catch(() => undefined);
  if (!module) return tellFailure('The themes did not load.', () => void openWall(text, problem));
  if (state.wall) return;
  place = scrollY;
  show({ wall: { text, problem }, side: false });
  scrollTo({ top: 0, behavior: 'instant' });
  document.documentElement.classList.add('is-wall');
  afterDrawing(() => {
    const current = find('.wall [aria-pressed=true]')!;
    if (!problem && current.getBoundingClientRect().top > innerHeight - 160) {
      current.scrollIntoView({ block: 'center' });
    }
    (problem ? find('.wall input')! : current).focus({ preventScroll: true });
    if (calm.matches) return;
    // The pictures are there before the wall moves.
    const waiting = covered = move([HIDDEN, HIDDEN], PICTURES_LIMIT_MS * 4);
    const pictures = [...document.querySelectorAll<HTMLImageElement>('.wall img')]
      .filter((picture) => picture.getBoundingClientRect().top < innerHeight);
    const decoded = Promise.all(pictures.map((picture) => picture.decode().catch(() => {})));
    void Promise.race([decoded, wait(PICTURES_LIMIT_MS)]).then(() => {
      // Somebody has closed the wall in the meantime.
      if (covered !== waiting) return;
      covered = undefined;
      waiting.cancel();
      move([HIDDEN, OPEN], 380);
    });
  });
}

export async function closeWall(): Promise<void> {
  if (isSinking) return;
  if (!calm.matches && !covered) {
    isSinking = true;
    // It sinks from where it is, also when it still rises.
    const { clipPath } = getComputedStyle(find('.wall')!);
    await move([clipPath === 'none' ? OPEN : clipPath, HIDDEN], 320).finished.catch(() => {});
    isSinking = false;
  }
  covered = undefined;
  show({ wall: undefined });
  document.documentElement.classList.remove('is-wall');
  scrollTo({ top: place, behavior: 'instant' });
  afterDrawing(() =>
    (wallOpener?.isConnected ? wallOpener : find('.name'))?.focus({ preventScroll: true })
  );
}

/** The app takes the theme behind the wall. Then the wall sinks. */
export async function chooseTheme(id: string): Promise<void> {
  if (isSinking) return;
  place = 0;
  act.theme(id);
  const isInApp = change(`Theme: ${theme(id).label}`);
  // The mark in the wall does not wait.
  show();
  await Promise.all([
    Promise.race([isInApp, wait(THEME_LIMIT_MS)]),
    // The mark reaches the name of the theme first.
    wait(calm.matches ? 0 : 180),
  ]);
  scrollTo({ top: 0, behavior: 'instant' });
  await closeWall();
}

/** Open what a visitor has put into the field of the wall. */
export async function openFromWall(input: string | File): Promise<string | undefined> {
  const problem = (await openLook(input))?.message;
  if (!problem) await closeWall();
  return problem;
}

/* The keyboard. */

/** One key for one action. The app in the frame sends its keys here too. */
export function press({ key, ctrlKey, metaKey, shiftKey }: PressedKey): void {
  if (ctrlKey || metaKey) return step(shiftKey ? 'redo' : 'undo');
  if (key === 'Escape') {
    if (state.wall) return void closeWall();
    if (state.full) return setFull(false);
    if (state.side) closeList();
    return;
  }
  if (state.wall) return;
  switch (key.toLowerCase()) {
    case 'r':
      return void shuffle();
    case 'd':
      return setAppScheme(appScheme() === 'dark' ? 'light' : 'dark');
    case '/':
      return void openList({ focus: 'find' });
  }
}

const TEXT = 'input:not([type=radio], [type=range], [type=color]), textarea, select';

export function onKeyDown(event: KeyboardEvent): void {
  const { key, ctrlKey, metaKey, altKey, target } = event;
  if (key === 'Escape') return press(event);
  if (altKey || (target as Element).matches(TEXT)) return;
  if (ctrlKey || metaKey ? key.toLowerCase() !== 'z' : !/^[rd/]$/i.test(key)) return;
  event.preventDefault();
  press(event);
}

/* What did not work. */

export const tellFailure = (...about: Parameters<typeof failure>): void =>
  show({ notice: failure(...about) });
