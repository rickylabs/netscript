/** From a change to the app: the theme function, the code, the address and the message to the app. */
import { DEFAULT_ICON_LIBRARY } from '../catalog.ts';
import type { ThemeSettings } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { showInApp } from './app/frame.ts';
import { codec, engine } from './load.ts';
import {
  appScheme,
  facts,
  iconsNow,
  type Look,
  look,
  type Settled,
  show,
  state,
  styleOf,
  theme,
} from './state.ts';

/** A place in the window of the page. */
export type Point = readonly [x: number, y: number];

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
/** The history of the last look that has a code. */
let written: typeof state.history | undefined;

/**
 * Show the current state. The controls answer first, the app and the code follow in the next frame,
 * and of many changes in a row only the last one counts. With a place, the app opens from there.
 */
export async function refresh(from?: Point): Promise<void> {
  const id = ++turn;
  written ??= state.history;
  show({ notice: undefined });
  await nextFrame();
  if (id !== turn) return;
  const { history } = state;
  if (state.settled.look !== history.look || state.settled.unknown) {
    const settled = await settle(history.look).catch(() => undefined);
    if (id !== turn) return;
    if (!settled) return goBack(history);
    written = history;
    show({ settled, notice: noticeOf(settled) });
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
  }, from);
}

/** Without its code, the command would belong to another look than the app. */
function goBack(failed: typeof state.history): void {
  state.history = written!;
  show({
    notice: {
      text: 'This choice did not load, so the last look is back.',
      action: {
        label: 'Try again',
        run() {
          state.history = failed;
          void refresh();
        },
      },
    },
  });
}

function noticeOf({ outcome, unknown }: Settled): typeof state.notice {
  if (outcome?.message) return { text: outcome.message };
  if (unknown) {
    return {
      text: 'The colors did not load, so the app shows the ones of the theme.',
      action: { label: 'Try again', run: () => void refresh() },
    };
  }
}

/** The address opens this look again. A page that came from JSON keeps the form of its link. */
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

/** Read a code, a link, JSON or a file. An earlier code says nothing about the colors, so they stay. */
export async function readLook(input: string | File): Promise<{ look: Look; json: boolean }> {
  const { readChoice } = await codec.get();
  const { theme: id, settings, complete, json = false } = await readChoice(
    input,
    facts.themes.map(({ id }) => id),
  );
  return {
    look: { theme: id, settings: complete ? settings : { ...look().settings, ...settings } },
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
