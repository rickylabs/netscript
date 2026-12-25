/** From a change to the app: the theme function, the code, the address and the message to the app. */
import { DEFAULT_ICON_LIBRARY } from '../catalog.ts';
import type { ThemeSettings } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { startHistory, switchTheme, withSetting } from '../builder-state.ts';
import { type Entrance, showInApp } from './app/frame.ts';
import { codec, earlierCodes, engine } from './load.ts';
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
  state,
  styleOf,
  theme,
} from './state.ts';

const isEmpty = (values: object): boolean => !Object.keys(values).length;

/** Ask the theme function and the codec. Without the first, the code still keeps the settings. */
async function settle(next: Look): Promise<Settled> {
  const { icons = DEFAULT_ICON_LIBRARY, ...own } = next.settings;
  const style = styleOf(next);
  if (isEmpty(next.settings)) return { look: next, code: theme(next.theme).code };
  const [outcome, { writeChoice }] = await Promise.all([
    isEmpty(style)
      ? undefined
      : engine.get().then(({ brandTheme }) => brandTheme(next.theme, style)).catch(() => null),
    codec.get(),
  ]);
  const { code } = writeChoice(next.theme, { ...own, ...outcome?.settings, icons });
  return { look: next, code, ...(outcome ? { outcome } : { unknown: outcome === null }) };
}

/** The settings as the app shows them: checked colors, forms and charts. */
function settingsInApp({ look: { settings }, outcome }: Settled): ThemeSettings {
  const { icons: _icons, scheme: _scheme, ...own } = settings;
  return { ...own, ...outcome?.settings };
}

let turn = 0;
/** The history of the last look that got its code here. */
let written: typeof state.history | undefined;

/**
 * Show the current state. The controls answer first, the app and the code follow in the next frame,
 * and of many changes in a row only the last one counts.
 */
export async function refresh(entrance?: Entrance): Promise<void> {
  const id = ++turn;
  show({ notice: undefined });
  // While the whole page opens there are no frames, and it waits for this look.
  if (entrance !== 'with the page') await nextFrame();
  if (id !== turn) return;
  const { history } = state;
  if (state.settled.look !== history.look || state.settled.unknown) {
    const settled = await settle(history.look).catch(() => undefined);
    if (id !== turn) return;
    if (settled) {
      written = history;
      show({ settled, notice: noticeOf(settled) ?? state.notice });
      writeAddress();
    } else {
      goBack(history);
      // The last look does not open a second time. An app that has waited for the new one takes it.
      if (entrance !== 'with the page') entrance = undefined;
    }
  } else if (state.json || location.hash.startsWith('#theme=')) {
    // The same look can come in another form.
    writeAddress();
  }
  const { settled } = state;
  await showInApp({
    theme: look().theme,
    scheme: appScheme(),
    icons: iconsNow(),
    settings: settingsInApp(settled),
    brandCss: settled.outcome?.css ?? '',
    fontIds: settled.outcome?.fontIds,
  }, entrance);
}

/** Without its code, the command would belong to another look than the app. */
function goBack(failed: typeof state.history): void {
  state.history = written ?? startHistory(state.settled.look);
  show({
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
