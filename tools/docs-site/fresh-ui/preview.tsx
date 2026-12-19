import { type ComponentType, h, render } from 'preact';
import { ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { DEFAULT_PRESET, type PresetCatalog } from './catalog.ts';

/** A lazily imported preview module: a component example or a Northwind screen. */
export type PreviewLoader = () => Promise<{ examples: Readonly<Record<string, ComponentType>> }>;

/** Builder-owned preview choices; the iframe URL carries the same values for a full page. */
interface PreviewState {
  theme: string;
  scheme: string;
  icons: string;
  component: string;
  /** The reader's own color, or an empty string for the color of the theme. */
  primary: string;
  /** The reader's color for dark mode, or an empty string. */
  primaryDark: string;
  /** The stylesheet of these colors, from the builder. A page opened on its own computes it. */
  brandCss?: string;
}

/**
 * Mount actual copy-mode registry components inside a CSS-isolated static document.
 *
 * The builder updates an open preview with `ns-builder-state` messages, so preset, scheme, icon
 * set and screen changes re-render in place instead of reloading the document.
 */
export async function start(
  loaders: Readonly<Record<string, PreviewLoader>>,
  initial: string,
): Promise<void> {
  const catalog: PresetCatalog = await (await fetch(new URL('../presets.json', import.meta.url)))
    .json();
  const query = new URL(location.href).searchParams;
  const root = document.documentElement;
  const mount = document.querySelector<HTMLElement>('#preview')!;
  const embedded = parent !== window;
  const fonts = document.querySelector<HTMLLinkElement>('#preview-fonts')!;
  const brand = document.head.appendChild(document.createElement('style'));
  let stylesheet = document.querySelector<HTMLLinkElement>('#preview-tokens')!;
  let state: PreviewState = {
    theme: query.get('theme') ?? DEFAULT_PRESET,
    scheme: query.get('scheme') ?? initialScheme(embedded),
    icons: query.get('icons') ?? 'lucide',
    component: initial,
    primary: query.get('primary') ?? '',
    primaryDark: query.get('primaryDark') ?? '',
  };
  const resize = (): void => {
    if (!embedded) return;
    parent.postMessage({
      type: 'ns-doc-preview-size',
      height: Math.ceil(document.body.getBoundingClientRect().height),
    }, location.origin);
  };
  const paint = async (): Promise<void> => {
    const { theme, scheme, icons, component, primary, primaryDark, brandCss } = state;
    const preset = catalog.presets.find((p) => p.id === theme) ??
      catalog.presets.find((p) => p.id === DEFAULT_PRESET)!;
    const override = brandCss ??
      (primary || primaryDark
        ? (await (await import('./brand.ts')).brandTheme(preset.id, { primary, primaryDark })).css
        : '');
    const href = new URL(preset.id + '.css', stylesheet.href).href;
    if (stylesheet.href !== href || !stylesheet.sheet) {
      // Keep the current preset applied until the next one has loaded, so a switch never flashes.
      const next = stylesheet.cloneNode() as HTMLLinkElement;
      await new Promise<void>((resolve, reject) => {
        next.onload = () => resolve();
        next.onerror = () => reject(new Error('Cannot load preset stylesheet: ' + preset.id));
        next.href = href;
        stylesheet.after(next);
      });
      stylesheet.remove();
      stylesheet = next;
      // Only the fonts that the theme's app imports; the browser requests the ones in use.
      fonts.href = new URL(preset.id + '.css', fonts.href).href;
    }
    brand.textContent = override;
    const view = loaders[component] && (await loaders[component]()).examples[component];
    if (!view) throw new Error('Unknown component preview: ' + component);
    Object.assign(root.dataset, {
      preset: preset.id,
      theme: preset.language,
      flavor: preset.flavor ?? '',
      density: preset.density.toLowerCase(),
      scheme: scheme === 'dark' ? 'dark' : 'light',
      icons,
    });
    const iconSet = ICON_SETS[icons as keyof typeof ICON_SETS] ?? ICON_SETS.lucide;
    // The static loading notice is not part of the Preact tree; drop it before the first render.
    if (!root.dataset.previewReady) mount.replaceChildren();
    render(h(IconProvider, { iconSet, children: h(view, {}) }), mount);
    root.dataset.previewReady = component;
    resize();
  };
  // Updates apply in order; a burst of changes paints only the latest state.
  let queue = Promise.resolve();
  let latest = 0;
  const update = (next: Partial<PreviewState>): Promise<void> => {
    state = { ...state, ...next };
    const id = ++latest;
    // A failed paint is reported once and must not block later updates.
    queue = queue.catch(() => undefined).then(() => id === latest ? paint() : undefined);
    return queue;
  };
  addEventListener('message', (event) => {
    if (
      event.origin !== location.origin || event.source !== parent ||
      event.data?.type !== 'ns-builder-state'
    ) return;
    update(event.data.state).catch(reportError);
  });
  // Screen links switch in place; inside the builder the builder's screen tabs follow.
  const show = (screen: string): void => {
    if (!loaders[screen]) return;
    if (embedded) parent.postMessage({ type: 'ns-preview-screen', screen }, location.origin);
    const url = new URL(location.href);
    url.searchParams.set('component', screen);
    history.replaceState(null, '', url);
    update({ component: screen }).catch(reportError);
  };
  mount.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="?component="]');
    if (!link) return;
    event.preventDefault();
    show(new URLSearchParams(link.getAttribute('href')!.slice(1)).get('component')!);
  });
  addEventListener('ns-preview-navigate', (event) => show((event as CustomEvent<string>).detail));
  // Example forms demonstrate controls; submitting must not navigate the static preview.
  mount.addEventListener('submit', (event) => event.preventDefault());
  new ResizeObserver(resize).observe(document.body);
  await update({});
  if (embedded) parent.postMessage({ type: 'ns-preview-ready' }, location.origin);
}

/** An embedded preview opens in the docs page's scheme; a full page follows the system. */
function initialScheme(embedded: boolean): string {
  try {
    if (embedded) return parent.document.documentElement.dataset.scheme ?? 'light';
  } catch { /* A cross-origin parent keeps the system scheme. */ }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
