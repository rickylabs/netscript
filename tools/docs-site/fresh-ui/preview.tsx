import type { ComponentType } from 'preact';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import type { Editor } from './create/edit/mode.ts';
import { twice } from '../../../apps/docs/landing/client/files.ts';
import { PLAIN } from './create/app/messages.ts';
import {
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_STYLE,
  type PresetCatalog,
  type PresetChoice,
  STYLE_SETTINGS,
} from './catalog.ts';

/** A lazily imported preview module: a component example or an Acme screen. */
export type PreviewLoader = () => Promise<PreviewModule>;

interface PreviewModule {
  examples: Readonly<Record<string, ComponentType>>;
  /** Loads the styles that only this screen needs. */
  ready?: () => Promise<void>;
}

/** Builder-owned preview choices; the iframe URL carries the same values for a full page. */
interface PreviewState {
  theme: string;
  scheme: string;
  icons: string;
  component: string;
  form?: string;
  /** The reader's own colors, gray, page and fonts. */
  settings: ThemeSettings;
  /** The stylesheet of these settings, from the builder. A page opened on its own computes it. */
  brandCss?: string;
  /** Local stylesheets for all fonts in the app's import list. */
  fontIds?: readonly string[];
  /** The builder shows this look as a picture, so nothing in it moves. */
  still?: boolean;
}

/**
 * Mount actual copy-mode registry components inside a CSS-isolated static document.
 *
 * The builder updates an open preview with `ns-builder-state` messages, so preset, scheme, icon
 * set and screen changes re-render in place instead of reloading the document.
 *
 * The first screen of the builder is HTML from the site build. Colors and light or dark are
 * stylesheets, so they need no render. Preact and the components load when the reader uses the
 * preview, or with a choice that changes the markup, such as a theme with charts of its own.
 *
 * In a frame with `data-editor`, a press on a part opens the choices for it, until the builder shows
 * the app alone.
 */
export async function start(
  loaders: Readonly<Record<string, PreviewLoader>>,
  initial: string,
): Promise<void> {
  let presets: Promise<PresetCatalog> | undefined;
  /** After a failure the next look asks again. */
  const loadPresets = (): Promise<PresetCatalog> => {
    if (!presets) {
      presets = twice(async () => {
        const response = await fetch(new URL('../presets.json', import.meta.url));
        if (!response.ok) throw new Error(`The themes did not load: ${response.status}.`);
        return await response.json();
      });
      presets.catch(() => presets = undefined);
    }
    return presets;
  };
  loadPresets();
  const query = new URL(location.href).searchParams;
  const root = document.documentElement;
  const mount = document.querySelector<HTMLElement>('#preview')!;
  /** The screen that the page holds as finished HTML, until Preact takes over. */
  let finished = mount.dataset.finished;
  /** The reader uses the finished screen, so it needs its components. */
  let used = false;
  /** The control of the latest click on the finished screen. */
  let clicked: HTMLElement | undefined;
  const beforeLive = new AbortController();
  const embedded = parent !== window;
  const fonts = document.querySelector<HTMLLinkElement>('#preview-fonts')!;
  const brand = document.head.appendChild(document.createElement('style'));
  let stylesheet = document.querySelector<HTMLLinkElement>('#preview-tokens')!;
  let state: PreviewState = {
    theme: query.get('theme') ?? DEFAULT_PRESET,
    scheme: query.get('scheme') ?? initialScheme(embedded),
    icons: query.get('icons') ?? DEFAULT_ICON_LIBRARY,
    component: initial,
    form: query.get('form') ?? undefined,
    settings: Object.fromEntries(
      [...STYLE_SETTINGS, ...[...query.keys()].filter((key) => key.startsWith('chart-'))].flatMap(
        (name) => {
          // Links from before the theme codes have another name for the second color.
          const value = query.get(name) ??
            (name === 'primary-dark' ? query.get('primaryDark') : '');
          return value ? [[name, value]] : [];
        },
      ),
    ),
  };
  const resize = (): void => {
    if (!embedded) return;
    parent.postMessage({
      type: 'ns-doc-preview-size',
      height: Math.ceil(document.body.getBoundingClientRect().height),
    }, location.origin);
  };
  /** The builder tells the reader. Its status line is the only one on the page. */
  const fail = (error: unknown): void => {
    reportError(error);
    if (embedded) parent.postMessage({ type: 'ns-preview-failed' }, location.origin);
  };
  let overrides: typeof import('./preview-overrides.ts') | undefined;
  let editor: Editor | undefined;
  /** The charts of the theme that the page shows. */
  let shownCharts: PresetChoice['charts'];
  const load = async (
    { component, icons, settings }: PreviewState,
    charts?: PresetChoice['charts'],
    finishedCharts?: PresetChoice['charts'],
  ): Promise<() => void> => {
    const [live, module] = await Promise.all([import('./live.tsx'), loaders[component]?.()]);
    const view = module?.examples[component];
    if (!view) throw new Error('Unknown component preview: ' + component);
    const start = component === finished ? finishedCharts : undefined;
    await module.ready?.();
    return () => live.show(mount, view, icons, start, charts, settings);
  };
  const paint = async (): Promise<void> => {
    const current = state;
    const { theme, scheme, icons, component, settings, form } = current;
    if (form || Object.keys(settings).length || (!embedded && query.size)) {
      overrides ??= await twice(() => import('./preview-overrides.ts'));
    }
    const catalog = await loadPresets();
    const usual = catalog.presets.find((p) => p.id === DEFAULT_PRESET)!;
    const preset = catalog.presets.find((p) => p.id === theme) ?? usual;
    // Orders shows 35 daily samples on one surface. Keep the area and the weekly curves
    // smooth by default. The reader's chart settings still take precedence in live.tree.
    const charts: PresetChoice['charts'] = component === 'orders' && preset.id === 'tactile'
      ? { ...preset.charts, curve: 'smooth', forms: { ...preset.charts?.forms, time: 'area' } }
      : preset.charts;
    // The markup stays as the site build made it as long as nothing in it has to change.
    const changed = component !== finished || preset !== usual || icons !== DEFAULT_ICON_LIBRARY ||
      Object.keys(settings).some((key) => key.startsWith('chart-'));
    // A screen or an icon set that does not load leaves the one on the page. The theme still applies.
    let failure: unknown;
    const show = changed || used
      ? await twice(() => load(current, charts, usual.charts))
        .catch((error) => void (failure = error))
      : undefined;
    const override = overrides
      ? await overrides.applyOverrides(root, fonts, preset.id, query, current)
      : '';
    const href = new URL(preset.id + '.css', stylesheet.href).href;
    let next: HTMLLinkElement | undefined;
    if (stylesheet.href !== href || !stylesheet.sheet) {
      // Keep the current preset applied until the next one has loaded, so a switch never flashes.
      const link = stylesheet.cloneNode() as HTMLLinkElement;
      link.media = 'not all';
      await twice(() => loadLink(link, href, stylesheet));
      next = link;
    }
    const settle = root.dataset.previewReady ? editor?.change(!!current.still) : undefined;
    if (next) {
      next.media = 'all';
      stylesheet.remove();
      stylesheet = next;
      // Only the fonts that the theme's app imports; the browser requests the ones in use.
      fonts.href = new URL(preset.id + '.css', fonts.href).href;
    }
    brand.textContent = override;
    if (!failure) shownCharts = charts;
    Object.assign(root.dataset, {
      preset: preset.id,
      componentStyle: preset.style ?? DEFAULT_STYLE,
      theme: preset.language,
      flavor: preset.flavor ?? '',
      density: (override && settings.density) || preset.density.toLowerCase(),
      scheme: scheme === 'dark' ? 'dark' : 'light',
    });
    if (show) {
      // The loading notice, or another finished screen, is not part of this view.
      if (!root.dataset.previewLive && component !== finished) mount.replaceChildren();
      show();
      finished = undefined;
      beforeLive.abort();
      root.dataset.previewLive = 'true';
      root.dataset.icons = icons;
      const control = clicked;
      clicked = undefined;
      // Preact runs the effects of the first render after the next frame.
      if (control?.isConnected) requestAnimationFrame(() => setTimeout(() => control.click()));
    }
    // Keep the reader's place during theme edits. A new screen starts at its top, before
    // a link to a particular part of that screen scrolls it into view.
    if (!failure && root.dataset.previewReady && root.dataset.previewReady !== component) {
      scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    settle?.();
    resize();
    if (failure) throw failure;
    if (form && component === 'components') overrides?.showForm(form);
    root.dataset.previewReady = component;
  };
  // Updates apply in order; a burst of changes paints only the latest state.
  let queue = Promise.resolve();
  let latest = 0;
  let informed = false;
  const update = (next: Partial<PreviewState>): Promise<void> => {
    state = { ...state, still: false, ...next };
    const id = ++latest;
    // A failed paint is reported once and must not block later updates.
    queue = queue.catch(() => undefined).then(async () => {
      if (id !== latest) return;
      // The theme of a shared link comes with the first message of the builder.
      const complete = informed || root.dataset.previewWait !== 'builder';
      try {
        await paint();
      } finally {
        if (complete) delete root.dataset.previewWait;
      }
    });
    return queue;
  };
  addEventListener('message', (event) => {
    if (
      event.origin !== location.origin || event.source !== parent ||
      event.data?.type !== 'ns-builder-state'
    ) return;
    const { state: look, id, still } = event.data;
    // Light or dark of the page alone is not the look that a link waits for.
    informed ||= 'theme' in look;
    if (isShown) void startEditing();
    update({ form: undefined, ...look, still }).catch(fail).finally(() => {
      if (id) parent.postMessage({ type: 'ns-preview-drawn', id }, location.origin);
    });
  });
  const hasEditor = !!globalThis.frameElement?.hasAttribute('data-editor');
  /** The first screen is there, or it has failed. */
  let isShown = false;
  let isStarting = false;
  /** What a visitor has pressed before the editor was there. */
  let pressed: EventTarget | null = null;
  /** The editor marks the parts of the app. After a failure the next look or press tries again. */
  const startEditing = async (): Promise<void> => {
    if (!hasEditor || editor || isStarting) return;
    isStarting = true;
    try {
      const { startEditor } = await twice(() => import('./create/edit/mode.ts'));
      editor = await startEditor({
        open,
        use,
        charts: () => shownCharts,
        failed: fail,
        start: takePress,
      });
    } catch (error) {
      fail(error);
    } finally {
      isStarting = false;
    }
  };
  const beforeEditor = new AbortController();
  const takePress = (): void => {
    beforeEditor.abort();
    pressed?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    pressed = null;
  };
  if (hasEditor) {
    addEventListener('click', (event) => {
      if ((event.target as Element).closest(PLAIN)) return;
      event.preventDefault();
      event.stopPropagation();
      pressed = event.target;
      if (isShown) void startEditing();
    }, { capture: true, signal: beforeEditor.signal });
  }
  /** Load the components of the finished screen. */
  let use = (): void => {};
  if (finished) {
    // Themes do not wait for the components: these load beside the updates.
    let loading = false;
    use = async (): Promise<void> => {
      if (loading || !finished) return;
      loading = true;
      try {
        await twice(() => load(state));
        if (!finished) return;
        used = true;
        await update({});
      } catch (error) {
        // The finished screen still takes themes. The next use tries the components again.
        loading = false;
        clicked = undefined;
        fail(error);
      }
    };
    const { signal } = beforeLive;
    // The editor marks the finished screen, so there the components wait for a press.
    for (const type of hasEditor ? [] : ['pointerover', 'touchstart', 'focusin', 'keydown']) {
      mount.addEventListener(type, use, { passive: true, signal });
    }
    // A click on a control waits until the control works. Links to a screen work without it.
    mount.addEventListener('click', (event) => {
      const control = (event.target as Element).closest<HTMLElement>(
        'button, summary, label, input, a:not([href^="?component="])',
      );
      if (!control) return;
      event.preventDefault();
      event.stopPropagation();
      clicked = control;
      use();
    }, { capture: true, signal });
  }
  /** Scroll to the part of the screen that the address names. `scrollIntoView` would also move the page around. */
  const showPart = (): void => {
    const part = new URLSearchParams(location.search).get('part');
    const target = part && document.getElementById(part);
    if (!target) return;
    const free = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    scrollBy({ top: target.getBoundingClientRect().top - free - margin, behavior: 'instant' });
  };
  let opened = 0;
  // Screen links switch in place; inside the builder the builder's screen tabs follow.
  const open = async (screen: string | null, part?: string | null): Promise<void> => {
    if (!screen || !loaders[screen]) return;
    if (!part && screen === root.dataset.previewReady) {
      scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    if (embedded) parent.postMessage({ type: 'ns-preview-screen', screen }, location.origin);
    const url = new URL(location.href);
    url.searchParams.set('component', screen);
    if (part) url.searchParams.set('part', part);
    else url.searchParams.delete('part');
    history.replaceState(null, '', url);
    const id = ++opened;
    update({ component: screen });
    // Another theme can arrive before the screen is there, so this waits for the last update.
    for (let last; last !== queue;) await (last = queue);
    if (id === opened) showPart();
  };
  mount.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="?component="]');
    if (!link) return;
    event.preventDefault();
    const query = new URLSearchParams(link.getAttribute('href')!);
    open(query.get('component'), query.get('part')).catch(fail);
  });
  addEventListener('ns-preview-navigate', (event) => {
    open((event as CustomEvent<string>).detail).catch(fail);
  });
  // Example forms demonstrate controls; submitting must not navigate the static preview.
  mount.addEventListener('submit', (event) => event.preventDefault());
  new ResizeObserver(resize).observe(document.body);
  // A theme that does not load leaves the default theme. The builder can still send another one.
  await update({}).then(showPart).catch(fail);
  if (embedded) parent.postMessage({ type: 'ns-preview-ready' }, location.origin);
  isShown = true;
  await startEditing();
}

/** Load a stylesheet beside the current one. */
function loadLink(link: HTMLLinkElement, href: string, current: HTMLLinkElement): Promise<void> {
  return new Promise((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error('Cannot load the stylesheet ' + href));
    };
    link.href = href;
    current.after(link);
  });
}

/** An embedded preview opens in the docs page's scheme; a full page follows the system. */
function initialScheme(embedded: boolean): string {
  try {
    if (embedded) return parent.document.documentElement.dataset.scheme ?? 'light';
  } catch { /* A cross-origin parent keeps the system scheme. */ }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
