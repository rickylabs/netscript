/**
 * The app in the theme builder: a press on a part opens the choices that change it.
 *
 * The window of the choices needs Preact and real components, so it loads when the pointer reaches
 * the first part.
 *
 * @module
 */
import type { ChartSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { calm } from '../../../../../apps/docs/landing/client/motion.ts';
import { loadStylesheet } from '../../preview-stylesheet.ts';
import { EDITOR, type FromEditor, PLAIN, type ToEditor, type Tool } from '../app/messages.ts';
import { PAGE } from '../facts.ts';
import { lazy, settingFacts } from '../load.ts';
import { Marks } from './marks.ts';
import { morph, prepareMorph } from './morph.ts';
import { type Found, type Part, partAt, partOf } from './parts.ts';

/** The app that the editor works in. */
export interface App {
  /** Open a screen, and wait until it is there. */
  open(screen: string): Promise<void>;
  /** Load the components, so that the app works like an app. */
  use(): void;
  /** How the theme of the app draws charts. */
  charts(): ChartSettings | undefined;
  /** A file did not load. */
  failed(error: unknown): void;
  /** From now on the editor takes each press. */
  start(): void;
}

export interface Editor {
  /** Call it before a new look. The result runs after the look is there. */
  change(isStill: boolean): () => void;
}

/** A part whose choices are open. */
export interface Opened extends Found {
  readonly setting: string;
  /** The keyboard opened it, so the focus is visible. */
  readonly keys: boolean;
  /** Another number is another window. */
  readonly id: number;
  /** Another number is another place for the same window. */
  readonly place: number;
}

/** Sizes move this long, and the marks go with them. */
const FOLLOW_MS = 420;
/** More frames than this say no more. */
const SPOTS = 16;

const chooser = lazy(async () => {
  const [module] = await Promise.all([
    import('./window.tsx'),
    settingFacts.get(),
  ]);
  return module;
});

const TEXT = 'input:not([type=radio], [type=checkbox]), textarea, select';

const root = document.documentElement;
const mount = document.querySelector<HTMLElement>('#preview')!;

const tell = (message: FromEditor): void =>
  parent.postMessage({ type: EDITOR, ...message }, location.origin);
const behavior = (keys: boolean): ScrollBehavior => keys || calm.matches ? 'instant' : 'smooth';

export async function startEditor(app: App): Promise<Editor> {
  await loadStylesheet('create/edit.css');
  void prepareMorph(new URL('../' + PAGE.morph, import.meta.url)).catch(() => {});
  const layer = document.createElement('div');
  layer.id = 'tb';
  document.body.append(layer);
  const marks = new Marks(layer);

  let tool: Tool | undefined;
  let opened: Opened | undefined;
  /** The samples of the open setting are there. */
  let isReady = false;
  /** What the open part stands in, from the inside out. */
  let around: readonly HTMLElement[] = [];
  let hover: HTMLElement | undefined;
  let spots: readonly HTMLElement[] = [];
  let hint = true;
  let count = 0;

  function draw(): void {
    if (!tool) return;
    if (opened && !(isSeen(opened.element) && opened.element.matches(opened.part.at))) {
      // The app has drawn the part again, or its new form draws nothing.
      const element = nearest(opened.part) ?? around.find(isSeen);
      if (element) opened = { ...opened, element };
      else close();
    }
    if (hover && !hover.isConnected) hover = undefined;
    marks.draw({
      // Until its window is there, the open part has the mark of the pointer.
      hover: opened && !isReady ? opened.element : hover === opened?.element ? undefined : hover,
      spots,
      hint: hint && !tool.use && !opened,
    });
    const shown = { ...tool, charts: app.charts() };
    chooser.now?.drawWindow(layer, isReady ? opened : undefined, shown, {
      pick: (name, value) => tell({ event: 'set', name, value }),
      open: (setting) => void showSetting(setting).catch(app.failed),
      lock: (name) => tell({ event: 'lock', name }),
      showAll: (name) => tell({ event: 'all', name }),
      close,
    });
  }

  /** The open window takes the best place for it, and the app scrolls there. */
  function placeAgain(): void {
    opened = { ...opened!, place: opened!.place + 1 };
    draw();
  }

  let until = 0;
  let isMoved = false;
  /** The marks stay on their parts while sizes move. */
  function follow(): void {
    const isRunning = performance.now() < until;
    until = performance.now() + FOLLOW_MS;
    if (isRunning) return;
    const step = (): void => {
      draw();
      if (performance.now() < until) return void requestAnimationFrame(step);
      if (isMoved && opened && isReady && !chooser.now!.isInPlace()) placeAgain();
      isMoved = false;
    };
    requestAnimationFrame(step);
  }

  /** Parts have other places now, and the open window stays in sight. */
  function settle(): void {
    isMoved = true;
    follow();
  }

  async function open({ part, element }: Found, setting: string, keys: boolean): Promise<void> {
    hint = false;
    spots = [];
    hover = undefined;
    const id = ++count;
    opened = { part, element, setting, keys, id, place: 0 };
    around = parentsOf(element);
    isReady = false;
    draw();
    try {
      await showSetting(setting);
      follow();
    } catch (error) {
      if (id === count) close();
      app.failed(error);
    }
  }

  /** Show the choices of a setting at the open part, once its samples are there. */
  async function showSetting(setting: string): Promise<void> {
    const id = count;
    const module = await chooser.get();
    await module.prepareSamples(setting);
    if (id !== count || !opened) return;
    const isOtherTab = isReady;
    opened = { ...opened, setting };
    isReady = true;
    draw();
    // Another tab can have more choices.
    if (isOtherTab && !module.isInPlace()) placeAgain();
    tell({ event: 'opened', setting });
  }

  function hide(): void {
    opened = undefined;
    count++;
    draw();
  }

  /** The focus goes from the window to its part. */
  function close(): void {
    if (!opened) return;
    const { element } = opened;
    const hadFocus = layer.contains(document.activeElement);
    hide();
    if (hadFocus) focusOn(element);
    tell({ event: 'closed' });
  }

  /** Open a setting at its part. Another screen can show this part. */
  async function edit(setting: string, keys: boolean): Promise<void> {
    const part = partOf(setting);
    if (!part) return;
    let element = nearest(part);
    if (!element) {
      hide();
      try {
        await app.open(part.screen);
        element = nearest(part);
      } finally {
        if (!element) tell({ event: 'closed' });
      }
    }
    if (!element) return;
    bring(element, 'instant');
    await open({ part, element }, setting, keys);
  }

  function point(setting?: string): void {
    const part = !opened && setting ? partOf(setting) : undefined;
    spots = part
      ? visibleOf(part).filter((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return bottom > 0 && top < innerHeight;
      }).slice(0, SPOTS)
      : [];
    draw();
  }

  /** The list covers the app below this height. The main button shows most settings, so it stays in sight. */
  function keepAbove(height: number): void {
    const button = mount.querySelector('.ns-page-header .ns-btn:last-child, main .ns-btn');
    if (!button) return;
    const { top, bottom } = button.getBoundingClientRect();
    if (bottom > height - 14 && top < innerHeight) {
      scrollBy({ top: bottom - height + 16, behavior: behavior(false) });
    }
  }

  function takeTool(next: Tool): void {
    const isFirst = !tool;
    // A native dialog would keep the editor inert after returning from full size.
    if (tool?.use && !next.use) {
      for (const item of mount.querySelectorAll<HTMLElement>(':popover-open')) item.hidePopover();
      for (const dialog of mount.querySelectorAll<HTMLDialogElement>('dialog:modal')) {
        dialog.close();
      }
    }
    tool = next;
    for (const [name, color] of Object.entries(next.colors)) {
      layer.style.setProperty(`--tb-${name}`, color);
    }
    if (next.known) hint = false;
    root.toggleAttribute('data-edit', !next.use);
    if (next.use) {
      close();
      hover = undefined;
      app.use();
    }
    draw();
    if (isFirst) app.start();
  }

  addEventListener('message', ({ data, source, origin }) => {
    if (source !== parent || origin !== location.origin || data?.type !== EDITOR) return;
    const message = data as ToEditor;
    switch (message.do) {
      case 'hello':
        return tell({ event: 'ready' });
      case 'tool':
        return takeTool(message.tool);
      case 'edit':
        return void edit(message.setting, message.keys).catch(app.failed);
      case 'point':
        return point(message.setting);
      case 'room':
        return keepAbove(message.height);
    }
  });

  const isOff = (target: Element): boolean =>
    !tool || tool.use || !!target.closest(`#tb, ${PLAIN}`);

  addEventListener('click', (event) => {
    const target = event.target as Element;
    if (isOff(target)) return;
    event.preventDefault();
    event.stopPropagation();
    const found = partAt(target);
    if (!found || found.element === opened?.element) return close();
    const keys = event.detail === 0;
    bring(found.element, behavior(keys));
    void open(found, found.part.settings[0], keys);
  }, true);
  // A press does not select text, and leaves the focus where it is.
  addEventListener('mousedown', (event) => {
    if (!isOff(event.target as Element)) event.preventDefault();
  }, true);
  addEventListener('pointermove', ({ pointerType, target }) => {
    if (pointerType !== 'mouse') return;
    const next = isOff(target as Element) ? undefined : partAt(target as Element)?.element;
    if (next === hover) return;
    if (next) {
      hint = false;
      void chooser.get().catch(() => {});
    }
    hover = next;
    draw();
  }, { passive: true });
  document.addEventListener('pointerleave', () => {
    hover = undefined;
    draw();
  });
  addEventListener('scroll', () => {
    if (opened || hover || spots.length || hint) draw();
  }, { passive: true });
  addEventListener('resize', settle);
  // A font or a chart that comes later can change the height of the app.
  new ResizeObserver(settle).observe(mount);
  // Check the top layer in capture. The app can close a menu before the key bubbles.
  addEventListener('keydown', (event) => {
    const { key, ctrlKey, metaKey, shiftKey, altKey } = event;
    const send = (): void => tell({ event: 'key', key: { key, ctrlKey, metaKey, shiftKey } });
    if (key === 'Escape') {
      if (mount.querySelector(':modal, :popover-open')) return;
      if (!opened) return send();
      const { element } = opened;
      close();
      return focusOn(element);
    }
    if (altKey || (event.target as Element).matches(TEXT)) return;
    const isUndo = (ctrlKey || metaKey) && key.toLowerCase() === 'z';
    const isShortcut = !ctrlKey && !metaKey && !tool?.use && /^[rd/]$/i.test(key);
    if (!isUndo && !isShortcut) return;
    event.preventDefault();
    send();
  }, true);
  tell({ event: 'ready' });

  return {
    change(isStill) {
      const goOn = morph(isStill);
      return () => {
        goOn();
        settle();
      };
    },
  };
}

/* Elements of a part. */

/** A thin bar counts, and a text only for screen readers does not. */
function isSeen(element: HTMLElement): boolean {
  const { width, height } = element.getBoundingClientRect();
  return Math.min(width, height) > 0 && Math.max(width, height) > 4 &&
    getComputedStyle(element).visibility !== 'hidden';
}

const visibleOf = (part: Part): HTMLElement[] =>
  [...mount.querySelectorAll<HTMLElement>(part.at)].filter((element) =>
    isSeen(element) && partAt(element)?.part === part
  );

function parentsOf(element: HTMLElement): HTMLElement[] {
  const parents: HTMLElement[] = [];
  for (let next = element.parentElement; next && next !== mount; next = next.parentElement) {
    parents.push(next);
  }
  return parents;
}

/** The element of a part that shows its choices best, close to what a visitor sees now. */
function nearest(part: Part): HTMLElement | undefined {
  const all = visibleOf(part);
  const inPage = all.filter((element) => element.closest('main'));
  const distance = (element: HTMLElement): number => {
    const { top, height } = element.getBoundingClientRect();
    // A number says less about a badge than a word. The main button says more than the others.
    const isNumber = element.matches('.ns-badge') && /^\d*$/.test(element.textContent!);
    const isMain = /^(?:primary|success)$/.test(element.dataset.variant ?? '');
    return Math.abs(top + height / 2 - innerHeight * .3) + (isNumber ? 5000 : 0) -
      (isMain ? 200 : 0);
  };
  return (inPage.length ? inPage : all).sort((a, b) => distance(a) - distance(b))[0];
}

/** A card or a title takes no focus by itself, so it can have it this once. */
function focusOn(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  if (element.contains(document.activeElement)) return;
  element.tabIndex = -1;
  element.dataset.tbFocus = '';
  element.addEventListener('blur', () => {
    element.removeAttribute('tabindex');
    delete element.dataset.tbFocus;
  }, { once: true });
  element.focus({ preventScroll: true });
}

/** Move a part to a place where its window has room. On a phone the window finds the place itself. */
function bring(element: HTMLElement, behavior: ScrollBehavior): void {
  if (innerWidth < 600) return;
  const { top, bottom, height } = element.getBoundingClientRect();
  if (top >= 70 && (bottom <= innerHeight * .55 || behavior === 'smooth')) return;
  const goal = Math.max(84, Math.min(innerHeight * .22, innerHeight - height - 300));
  scrollBy({ top: top - goal, behavior });
}
