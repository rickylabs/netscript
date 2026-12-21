import type { ComponentType } from 'preact';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  DEFAULT_ICON_LIBRARY,
  DEFAULT_PRESET,
  DEFAULT_STYLE,
  type PresetCatalog,
  STYLE_SETTINGS,
} from './catalog.ts';

/** A lazily imported preview module: a component example or an Acme screen. */
export type PreviewLoader = () => Promise<{ examples: Readonly<Record<string, ComponentType>> }>;

/** Builder-owned preview choices; the iframe URL carries the same values for a full page. */
interface PreviewState {
  theme: string;
  scheme: string;
  icons: string;
  component: string;
  /** The reader's own colors, gray, page and fonts. */
  settings: ThemeSettings;
  /** The stylesheet of these settings, from the builder. A page opened on its own computes it. */
  brandCss?: string;
  /** Local stylesheets for all fonts in the app's import list. */
  fontIds?: readonly string[];
}

/**
 * Mount actual copy-mode registry components inside a CSS-isolated static document.
 *
 * The builder updates an open preview with `ns-builder-state` messages, so preset, scheme, icon
 * set and screen changes re-render in place instead of reloading the document.
 *
 * The first screen of the builder is HTML from the site build. Themes, colors and light or dark are
 * stylesheets, so they need no render. Preact and the components load when the reader uses the
 * preview, or with a choice that changes the markup.
 */
export async function start(
  loaders: Readonly<Record<string, PreviewLoader>>,
  initial: string,
): Promise<void> {
  const presets: Promise<PresetCatalog> = fetch(new URL('../presets.json', import.meta.url))
    .then((response) => response.json());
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
  const ownFonts = new Map<string, { link: HTMLLinkElement; loaded: Promise<void> }>();
  /** Load the stylesheet of a chosen font once. The browser requests the weights in use. */
  const loadFont = (id: string): Promise<void> => {
    const existing = ownFonts.get(id);
    if (existing) return existing.loaded;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(`../catalog/${id}.css`, fonts.href).href;
    const loaded = new Promise<void>((resolve) => {
      link.onload = () => resolve();
      // Without its font, the text has the next one of its stack.
      link.onerror = () => {
        ownFonts.delete(id);
        link.remove();
        resolve();
      };
    });
    ownFonts.set(id, { link, loaded });
    fonts.after(link);
    return loaded;
  };
  const load = async ({ component, icons, settings }: PreviewState): Promise<() => void> => {
    const [live, module] = await Promise.all([import('./live.tsx'), loaders[component]?.()]);
    const view = module?.examples[component];
    if (!view) throw new Error('Unknown component preview: ' + component);
    return () => live.show(mount, view, icons, component === finished, settings);
  };
  const paint = async (): Promise<void> => {
    const { theme, scheme, icons, component, settings, brandCss, fontIds: localFonts } = state;
    const current = state;
    const catalog = await presets;
    const preset = catalog.presets.find((p) => p.id === theme) ??
      catalog.presets.find((p) => p.id === DEFAULT_PRESET)!;
    // The markup stays as the site build made it as long as nothing in it has to change.
    const changed = component !== finished || icons !== DEFAULT_ICON_LIBRARY ||
      Object.keys(settings).some((key) => key.startsWith('chart-'));
    // A screen or an icon set that does not load leaves the one on the page. The theme still applies.
    let failure: unknown;
    const show = changed || used
      ? await load(current).catch((error) => void (failure = error))
      : undefined;
    const { css: override, fontIds = [] } = brandCss !== undefined
      ? { css: brandCss, fontIds: localFonts }
      : STYLE_SETTINGS.some((name) => name in settings)
      ? await (await import('./brand.ts')).brandTheme(preset.id, settings)
      : { css: '' };
    await Promise.all(fontIds.map(loadFont));
    // A reset must restore the preset's original weights, even after visiting other themes.
    for (const [id, { link }] of ownFonts) {
      if (fontIds.includes(id)) continue;
      link.remove();
      ownFonts.delete(id);
    }
    const href = new URL(preset.id + '.css', stylesheet.href).href;
    if (stylesheet.href !== href || !stylesheet.sheet) {
      // Keep the current preset applied until the next one has loaded, so a switch never flashes.
      const next = stylesheet.cloneNode() as HTMLLinkElement;
      await new Promise<void>((resolve, reject) => {
        next.onload = () => resolve();
        next.onerror = () => {
          next.remove();
          reject(new Error('Cannot load preset stylesheet: ' + preset.id));
        };
        next.href = href;
        stylesheet.after(next);
      });
      stylesheet.remove();
      stylesheet = next;
      // Only the fonts that the theme's app imports; the browser requests the ones in use.
      fonts.href = new URL(preset.id + '.css', fonts.href).href;
    }
    brand.textContent = override;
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
    resize();
    if (failure) throw failure;
    root.dataset.previewReady = component;
  };
  // Updates apply in order; a burst of changes paints only the latest state.
  let queue = Promise.resolve();
  let latest = 0;
  let informed = false;
  const update = (next: Partial<PreviewState>): Promise<void> => {
    state = { ...state, ...next };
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
    informed = true;
    update(event.data.state).catch(fail);
  });
  if (finished) {
    // Themes do not wait for the components: these load beside the updates.
    let loading = false;
    const use = async (): Promise<void> => {
      if (loading) return;
      loading = true;
      try {
        await load(state);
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
    for (const type of ['pointerover', 'touchstart', 'focusin', 'keydown']) {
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
  /** Scroll to the part of the screen that the address names. */
  const showPart = (): void => {
    const part = new URLSearchParams(location.search).get('part');
    if (part) document.getElementById(part)?.scrollIntoView();
  };
  let opened = 0;
  // Screen links switch in place; inside the builder the builder's screen tabs follow.
  const open = (screen: string | null, part?: string | null): void => {
    if (!screen || !loaders[screen]) return;
    if (embedded) parent.postMessage({ type: 'ns-preview-screen', screen }, location.origin);
    const url = new URL(location.href);
    url.searchParams.set('component', screen);
    if (part) url.searchParams.set('part', part);
    else url.searchParams.delete('part');
    history.replaceState(null, '', url);
    const id = ++opened;
    update({ component: screen });
    // Another theme can arrive before the screen is there, so this waits for the last update.
    const shown = async (): Promise<void> => {
      for (let last; last !== queue;) await (last = queue);
      if (id === opened) showPart();
    };
    shown().catch(fail);
  };
  mount.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="?component="]');
    if (!link) return;
    event.preventDefault();
    const query = new URLSearchParams(link.getAttribute('href')!);
    open(query.get('component'), query.get('part'));
  });
  addEventListener('ns-preview-navigate', (event) => open((event as CustomEvent<string>).detail));
  // Example forms demonstrate controls; submitting must not navigate the static preview.
  mount.addEventListener('submit', (event) => event.preventDefault());
  new ResizeObserver(resize).observe(document.body);
  // A theme that does not load leaves the default theme. The builder can still send another one.
  await update({}).then(showPart).catch(fail);
  if (embedded) parent.postMessage({ type: 'ns-preview-ready' }, location.origin);
}

/** An embedded preview opens in the docs page's scheme; a full page follows the system. */
function initialScheme(embedded: boolean): string {
  try {
    if (embedded) return parent.document.documentElement.dataset.scheme ?? 'light';
  } catch { /* A cross-origin parent keeps the system scheme. */ }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
