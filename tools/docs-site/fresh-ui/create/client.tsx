/**
 * The script of the theme builder. The site build has drawn the page in its first state, so this
 * takes over the elements that are there, opens a shared look, and connects the app in the frame.
 *
 * @module
 */
import { hydrate } from 'preact';
import { chooseScheme, isDark, onScheme } from '../../../../apps/docs/client/theme.ts';
import {
  closedInApp,
  middleOf,
  onKeyDown,
  onPhone,
  openList,
  openLook,
  openWall,
  pick,
  press,
  tellFailure,
  toggleLock,
} from './actions.ts';
import { connectFrame, tellEditor } from './app/frame.ts';
import type { FromEditor, Tool } from './app/messages.ts';
import { PAGE, type PageFacts } from './facts.ts';
import { reveal } from './load.ts';
import { linkedLook, NotLoaded, readLook, refresh } from './look.ts';
import { APP, Page } from './page.tsx';
import { act, appScheme, look, setup, show, state } from './state.ts';

const CIRCLE_MS = 720;

const root = document.documentElement;
const byId = (id: string): HTMLElement => document.getElementById(id)!;

setup(JSON.parse(byId(PAGE.facts).textContent!) as PageFacts);

/* The header and the footer stand outside of the part that changes. */

const schemeButton = document.querySelector<HTMLButtonElement>('[data-scheme-button]')!;
const footer = document.querySelector<HTMLElement>('.foot')!;

/** The page and the app change together, in one circle from the button. */
async function changeScheme(): Promise<void> {
  const next = isDark() ? 'light' : 'dark';
  const change = (): Promise<void> => {
    state.scheme = next;
    state.said = `Page and app: ${next}`;
    return chooseScheme(next);
  };
  const module = await reveal.get().catch(() => undefined);
  if (!module?.hasCircle()) return change();
  await module.openAsCircle(change, { at: middleOf(schemeButton), duration: CIRCLE_MS });
}
schemeButton.addEventListener('click', () => void changeScheme());

if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  for (const key of footer.querySelectorAll('[data-mac]')) {
    key.textContent = key.getAttribute('data-mac');
  }
}

/* The editor in the app shows the colors of the front, the settings and the locks. */

let told = '';

function tellTool(): void {
  const style = getComputedStyle(document.querySelector('.front')!);
  const color = (name: string): string => style.getPropertyValue(name).trim();
  const tool: Tool = {
    colors: {
      ink: color('--front'),
      on: color('--on'),
      side: color('--side'),
      dim: color('--dim'),
    },
    settings: look().settings,
    locks: [...state.locks],
    use: state.full,
    known: state.side || state.history.past.length > 0,
  };
  const text = JSON.stringify(tool);
  if (text === told) return;
  told = text;
  void tellEditor({ do: 'tool', tool });
}

function afterDraw(): void {
  root.dataset.app = appScheme();
  footer.inert = !!state.wall;
  tellTool();
}

function onEditor(message: FromEditor): void {
  switch (message.event) {
    case 'set':
      return pick(message.name, message.value);
    case 'lock':
      return toggleLock(message.name);
    case 'opened':
      return show({ inApp: message.setting, ...(onPhone() && { side: false }) });
    case 'closed':
      return closedInApp();
    case 'all':
      return void openList({ group: 'type', row: message.name, focus: 'row' });
    case 'key':
      return press(message.key);
  }
}

/* The first look. */

/** Open the look of the address. A text that cannot be read stands in the wall, with the reason. */
async function openAddress(text = linkedLook()): Promise<void> {
  if (text) {
    try {
      const { look: linked, json } = await readLook(text);
      state.json = json;
      act.start(linked);
      await refresh();
    } catch (error) {
      if (error instanceof NotLoaded) {
        tellFailure('The look of this link did not load.', () => void openAddress(text));
      } else void openWall(text, (error as Error).message);
    }
  }
  delete root.dataset.wait;
}

/** A visitor can press something before this script is there. The press counts now. */
function repeatPress(): void {
  const control = document.querySelector<HTMLElement>('[data-pressed]');
  if (!control) return;
  control.removeAttribute('data-pressed');
  if (control instanceof HTMLInputElement) {
    control.dispatchEvent(new Event('change', { bubbles: true }));
  } else control.click();
}

const mount = byId(PAGE.app);
const frame = mount.querySelector('iframe')!;

// The script takes over the page as the build has drawn it, and changes it afterwards.
hydrate(<Page address={frame.getAttribute('src') ?? APP} onDraw={afterDraw} />, mount);
onScheme((dark) => {
  show({ page: dark ? 'dark' : 'light' });
  if (root.dataset.builderReady) return refresh('with the page');
});
connectFrame(frame, {
  ready: () => {},
  failed: () => tellFailure('A part of the app did not load.', () => void refresh()),
  editor: onEditor,
});
addEventListener('hashchange', async () => {
  if (!location.hash.startsWith('#theme=')) return;
  const problem = await openLook(location.hash);
  if (problem) void openWall(location.hash, problem);
});
void openAddress().then(() => {
  root.dataset.builderReady = 'true';
  addEventListener('keydown', onKeyDown);
  repeatPress();
});
