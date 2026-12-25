/** From a change to the app: the theme function, the code, the address and the message to the app. */
import type { ThemeSettings } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { startHistory, switchTheme, withSetting } from '../builder-state.ts';
import { loadForApp, planShuffle } from './ahead.ts';
import { appHasLook, type Point, showInApp } from './app/frame.ts';
import { loadTheme } from './files.ts';
import { codec, earlierCodes } from './load.ts';
import { settle } from './settle.ts';
import {
  appScheme,
  facts,
  failure,
  iconsNow,
  kept,
  type Look,
  look,
  type Settled,
  show,
  type State,
  state,
} from './state.ts';

/** The settings as the app shows them: checked colors, forms and charts. */
function settingsInApp({ look: { settings }, outcome }: Settled): ThemeSettings {
  const { icons: _icons, scheme: _scheme, ...own } = settings;
  return { ...own, ...outcome?.settings };
}

/** The front waits this long for the app. Then it goes ahead, and shows that the app is behind. */
const TOGETHER_MS = 300;
/** After this time a visitor can do something about it. */
const TOO_LONG_MS = 20_000;
/** The app of a link stays empty until it has the look, but for three seconds at most. */
const EMPTY_MS = 2_500;
const STILL_LOADING: State['notice'] = {
  text: 'The app is still loading this theme.',
  action: { label: 'Reload the page', run: () => location.reload() },
};
/** Runs while the front still shows the last look. */
let waiting: ReturnType<typeof setTimeout> | undefined;
/** Runs while the app does not have the look of the front. */
let tooLong: ReturnType<typeof setTimeout> | undefined;

function stopWaiting(): void {
  clearTimeout(waiting);
  waiting = undefined;
}

function startTime(): typeof tooLong {
  clearTimeout(tooLong);
  return tooLong = setTimeout(() => show({ notice: STILL_LOADING }), TOO_LONG_MS);
}

/** A page that opens with a look goes on without its app after a while, and says so. */
async function waitAtStart(): Promise<void> {
  const time = startTime();
  await new Promise((resolve) => setTimeout(resolve, EMPTY_MS));
  if (tooLong === time) show({ behind: true });
}

/** Let the front wait for the app. Of many presses in a row, the first one starts the time. */
function wait(): void {
  startTime();
  if (state.behind) return;
  // Whatever draws the front in the meantime shows that the app is behind.
  state.behind = true;
  waiting = setTimeout(() => {
    stopWaiting();
    show();
  }, TOGETHER_MS);
}

/** The app has the look of the front. */
function caughtUp(): void {
  stopWaiting();
  clearTimeout(tooLong);
  tooLong = undefined;
  if (!state.behind) return;
  show({ behind: false, ...(state.notice === STILL_LOADING && { notice: undefined }) });
}

const put = (next: Partial<State>): void => waiting ? void Object.assign(state, next) : show(next);

let turn = 0;
/** The history of the last look that got its code here. */
let written: typeof state.history | undefined;

/**
 * Show the current state. A control that changes one value answers first, and the app and the code
 * follow in the next frame. With a whole new look, the front and the app change together. Of many
 * changes in a row only the last one counts.
 */
export async function refresh(entrance?: Point, together = false): Promise<void> {
  const id = ++turn;
  const start = document.documentElement.dataset.builderReady ? [] : [waitAtStart()];
  if (together) wait();
  else stopWaiting();
  // The message about a slow app stays as long as it is true.
  if (together || state.notice !== STILL_LOADING) put({ notice: undefined });
  if (state.settled.look.theme !== look().theme) {
    void loadTheme(look().theme);
    // Another theme can draw parts and charts of its own.
    loadForApp();
  }
  await nextFrame();
  if (id !== turn) return;
  const { history } = state;
  if (state.settled.look !== history.look || state.settled.unknown) {
    const settled = await settle(history.look).catch(() => undefined);
    if (id !== turn) return;
    if (settled) {
      written = history;
      put({ settled, notice: noticeOf(settled) ?? state.notice });
      writeAddress();
    } else {
      goBack(history);
      // The last look does not open a second time. An app that has waited for the new one takes it.
      entrance = undefined;
    }
  } else if (state.json || location.hash.startsWith('#theme=')) {
    // The same look can come in another form.
    writeAddress();
  }
  const { settled } = state;
  const inApp = showInApp({
    theme: look().theme,
    scheme: appScheme(),
    icons: iconsNow(),
    settings: settingsInApp(settled),
    brandCss: settled.outcome?.css ?? '',
    fontIds: settled.outcome?.fontIds,
  }, entrance);
  void inApp.then(appHasLook).then(() => id === turn && caughtUp());
  await Promise.race([inApp, ...start]);
  if (id === turn) planShuffle();
}

/** Without its code, the command would belong to another look than the app. */
function goBack(failed: typeof state.history): void {
  state.history = written ?? startHistory(state.settled.look);
  put({
    notice: failure('This choice did not load, so the last look is back.', () => {
      state.history = failed;
      void refresh();
    }),
  });
}

function noticeOf({ outcome, unknown }: Settled): typeof state.notice {
  if (outcome?.message) return { text: outcome.message };
  if (unknown) {
    return failure(
      'The colors did not load, so the app shows the ones of the theme.',
      () => void refresh(),
    );
  }
}

/**
 * The address opens this look again. A page that came from JSON keeps this form of its link, also
 * for the next themes, because its visitor works with JSON.
 */
function writeAddress(): void {
  const address = new URL(location.href);
  const { code } = state.settled;
  if (state.json && codec.now) {
    address.searchParams.delete('preset');
    address.hash = codec.now.previewHash(code);
  } else {
    address.searchParams.set('preset', code);
    if (address.hash.startsWith('#theme=')) address.hash = '';
  }
  globalThis.history.replaceState(globalThis.history.state, '', address);
}

/** Nothing is wrong with the text, but the file that reads it did not load. */
export class NotLoaded extends Error {}
const notLoaded = (): never => {
  throw new NotLoaded('This did not load. Open it once more.');
};

/**
 * Read a code, a link, JSON or a file. An earlier code and the name of a theme say nothing about
 * the colors, so an own or locked value stays.
 */
export async function readLook(input: string | File): Promise<{ look: Look; json: boolean }> {
  const { readChoice } = await codec.get().catch(notLoaded);
  const { theme: id, settings, complete, json = false } = await readChoice(
    input,
    facts.themes.map(({ id }) => id),
    () => earlierCodes.get().catch(notLoaded),
  );
  if (complete) return { look: { theme: id, settings }, json };
  const next = switchTheme(look(), id, state.locks, kept);
  const { icons } = settings;
  return {
    look: icons && !state.locks.has('icons') ? withSetting(next, 'icons', icons) : next,
    json,
  };
}

/** The look that the address of the page asks for. */
export function linkedLook(): string | undefined {
  if (location.hash.startsWith('#theme=')) return location.hash;
  return new URLSearchParams(location.search).get('preset') || undefined;
}

function nextFrame(): Promise<void> {
  // A hidden tab has no frames.
  if (document.hidden) return Promise.resolve();
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}
