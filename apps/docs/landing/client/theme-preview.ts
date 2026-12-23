/**
 * The preview of the theme builder inside this page. It is a document of the same site with real
 * components, so a theme is one message, and a link in the preview opens the next screen.
 */
import { onScheme } from '../../client/theme.ts';
import { fromPreview } from '../../../../tools/docs-site/fresh-ui/preview-message.ts';
import { clamp } from './motion.ts';
import { fontsLoaded, isOnScreen, openAsCircle, sheetSettled } from './reveal.ts';

/** How large the screen is drawn, and how tall the window should be, in pixels of the screen. */
export interface PreviewSize {
  readonly scale: number;
  readonly goal: number;
}

export interface PreviewOptions {
  readonly theme: string;
  /** Places the frame in the page. It runs again when the window has another width. */
  readonly place: () => PreviewSize;
}

/** A theme is drawn a little smaller or larger, until a row of its cards ends at the edge. */
const ZOOM = { least: .8, most: 1.3 } as const;
/** Room between the last row and the edge, in pixels of the screen. */
const ROOM = { below: 8, around: 12 } as const;
const PARTS = '.shop-page > :not(.shop-grid), .shop-grid > *';

/** The screen does not scroll in the window, and its sidebar is as tall as the window. */
const EMBEDDED = `
html { overflow: hidden; touch-action: manipulation; }
body { padding: 0; }
@media (min-width: 1025px) {
  html:not([data-preset=bloom], [data-preset=brutal]) .ns-dashboard__sidebar {
    block-size: calc(100dvh / var(--zoom, 1)) !important;
  }
  html[data-component-style=style-cupertino] .ns-dashboard__sidebar {
    block-size: calc(100dvh / var(--zoom, 1) - 2 * var(--ns-frame-inset)) !important;
  }
}
@container (min-width: 800px) and (max-width: 960px) {
  .shop-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}`;

export class ThemePreview {
  readonly #frame: HTMLIFrameElement;
  readonly #window: HTMLElement;
  #theme: string;
  #size: PreviewSize;
  /** The first theme sets the height of the window, so the page below never moves. */
  #height = 0;
  #ready = false;
  #hidden: HTMLElement[] = [];
  /** The size of each theme and screen in this window. To find one takes many layouts. */
  readonly #zooms: Map<string, number> = new Map();

  constructor(frame: HTMLIFrameElement, { theme, place }: PreviewOptions) {
    this.#frame = frame;
    this.#window = frame.parentElement!;
    this.#theme = theme;
    this.#size = place();
    const start = (event: MessageEvent) => {
      if (!fromPreview(event, frame, 'ns-preview-ready')) return;
      removeEventListener('message', start);
      void this.#start(theme);
    };
    addEventListener('message', start);
    onScheme((dark) => this.#showScheme(dark ? 'dark' : 'light'));
    let width = innerWidth;
    addEventListener('resize', () => {
      if (innerWidth === width) return;
      width = innerWidth;
      this.#size = place();
      if (this.#ready) this.#fit();
    });
    frame.src = `${frame.dataset.src}?theme=${theme}`;
  }

  /** Show another theme. It opens as a circle from `x`, a share of the width of the window. */
  async setTheme(theme: string, x = .5): Promise<void> {
    this.#theme = theme;
    if (!this.#ready) return;
    // With its files in the cache a theme does not wait for the network. Without them it still works.
    await Promise.allSettled(
      [this.#link('tokens'), this.#link('fonts')].map(({ href }) =>
        fetch(new URL(`${theme}.css`, href))
      ),
    );
    if (theme !== this.#theme) return;
    if (!isOnScreen(this.#window)) return this.#applyTheme();
    const at = [x * this.#frame.contentWindow!.innerWidth, 0] as const;
    await openAsCircle(() => this.#applyTheme(), { at, page: this.#document });
  }

  get #document(): Document {
    return this.#frame.contentDocument!;
  }

  get #root(): HTMLElement {
    return this.#document.documentElement;
  }

  /** The name of the screen in the window. */
  get #screen(): string | undefined {
    return this.#root.dataset.previewReady;
  }

  #link(kind: 'tokens' | 'fonts'): HTMLLinkElement {
    return this.#document.querySelector<HTMLLinkElement>(`#preview-${kind}`)!;
  }

  async #start(theme: string): Promise<void> {
    this.#ready = true;
    const style = this.#document.createElement('style');
    style.textContent = EMBEDDED;
    this.#document.head.append(style);
    if (theme !== this.#theme) await this.#applyTheme();
    await this.#fontsLoaded();
    this.#fit();
    this.#frame.toggleAttribute('data-on', true);
    // A link in the preview has opened another screen. A theme only writes the same name again.
    let screen = this.#screen;
    new MutationObserver(() => {
      if (screen === this.#screen) return;
      screen = this.#screen;
      this.#fit(this.#height);
    }).observe(this.#root, { attributeFilter: ['data-preview-ready'] });
    // A link to a part of a screen scrolls there.
    this.#document.addEventListener('scroll', () => this.#hideRest());
  }

  #send(state: Readonly<Record<string, string>>): void {
    this.#frame.contentWindow!.postMessage({ type: 'ns-builder-state', state }, location.origin);
  }

  #showScheme(scheme: 'light' | 'dark'): void {
    if (!this.#ready) return;
    // The page takes a picture of the new scheme at once, so this does not wait for the message.
    this.#root.dataset.scheme = scheme;
    this.#send({ scheme });
  }

  async #applyTheme(): Promise<void> {
    const theme = this.#theme;
    this.#send({ theme });
    await this.#themeShown();
    // When the reader picks another theme on the way, that one finds its own size.
    if (theme === this.#theme) await this.#fontsLoaded();
    if (theme === this.#theme) this.#fit(this.#height);
  }

  /**
   * The frame has the picked theme, also when the reader picks another one on the way. A theme that
   * does not load leaves the one before.
   */
  #themeShown(): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        observer.disconnect();
        removeEventListener('message', fail);
        resolve();
      };
      const check = () => {
        if (this.#root.dataset.preset === this.#theme) end();
      };
      const fail = (event: MessageEvent) => {
        if (fromPreview(event, this.#frame, 'ns-preview-failed')) end();
      };
      const observer = new MutationObserver(check);
      observer.observe(this.#root, { attributeFilter: ['data-preset'] });
      addEventListener('message', fail);
      check();
    });
  }

  /** A theme can bring its own font, which changes the rows once it is there. */
  async #fontsLoaded(): Promise<void> {
    const link = this.#link('fonts');
    if (link.sheet?.href !== link.href) await sheetSettled(link);
    await fontsLoaded(this.#document);
  }

  /**
   * End the window below a row of cards. The first theme gets the window that suits it, and the
   * next ones a size of their own in a window of the same height.
   */
  #fit(height = 0): void {
    const { goal, scale } = this.#size;
    // The root keeps its size: a browser does not start a view transition of a root with a zoom.
    const zoomTo = (zoom: number) => {
      this.#root.style.setProperty('--zoom', `${zoom}`);
      this.#document.body.style.zoom = `${zoom}`;
    };
    if (!height) {
      this.#zooms.clear();
      zoomTo(1);
      const end = this.#nearestEnd(goal, 1);
      const suits = end < goal * 1.4 ? end * .93 + ROOM.around : goal;
      height = Math.round(suits * scale);
      this.#window.style.height = `${height}px`;
      this.#window.style.maxHeight = 'none';
    }
    this.#height = height;

    const name = `${this.#root.dataset.preset} ${this.#screen}`;
    const zoom = this.#zooms.get(name) ?? this.#findZoom(height / scale - ROOM.below, zoomTo);
    zoomTo(zoom);
    // Without its font the theme still has other rows.
    if (this.#document.fonts.status === 'loaded') this.#zooms.set(name, zoom);
    this.#keepPart(zoom);
    this.#hideRest();
  }

  /** The part of the screen that a link has opened keeps its place below the header of the app. */
  #keepPart(zoom: number): void {
    const view = this.#frame.contentWindow!;
    const name = new URLSearchParams(view.location.search).get('part');
    const part = name && this.#document.getElementById(name);
    if (!part) return;
    const { scrollPaddingTop } = view.getComputedStyle(this.#root);
    const { scrollMarginTop } = view.getComputedStyle(part);
    const place = parseFloat(scrollPaddingTop) + parseFloat(scrollMarginTop) * zoom;
    view.scrollBy({ top: part.getBoundingClientRect().top - place, behavior: 'instant' });
  }

  /**
   * A card that still does not fit stays out of sight. Further down in the screen no row ends at
   * the edge, so there every card shows.
   */
  #hideRest(): void {
    for (const part of this.#hidden) part.style.visibility = '';
    const edge = this.#height / this.#size.scale;
    this.#hidden = this.#document.scrollingElement!.scrollTop > 0 ? [] : this.#parts()
      .filter(({ top, bottom }) => top < edge && bottom > edge + 2)
      .map(({ part }) => part);
    for (const part of this.#hidden) part.style.visibility = 'hidden';
  }

  /** The size that puts the end of a row at `edge`. */
  #findZoom(edge: number, zoomTo: (zoom: number) => void): number {
    let zoom = 1;
    let best = { zoom: 0, left: Infinity };
    zoomTo(zoom);
    // Another size can break the lines at other words, so each step measures again.
    for (let step = 0; step < 6; step++) {
      const end = this.#nearestEnd(edge, zoom);
      const left = edge - end;
      if (left > 0 && left < best.left) best = { zoom, left };
      if (left > 4 && left < 20) break;
      const change = edge / (end + ROOM.around) - 1;
      zoom = clamp(zoom * (1 + change * (step > 2 ? .6 : 1)), ZOOM.least, ZOOM.most);
      zoomTo(zoom);
    }
    return best.zoom || zoom;
  }

  /** The end of a row that comes closest to `edge`, where no other card goes on. */
  #nearestEnd(edge: number, zoom: number): number {
    const parts = this.#parts();
    const reach = (edge + 2) / (ZOOM.least - .03);
    const far = (end: number) => Math.abs(Math.log(end / edge));
    return parts.map(({ bottom }) => bottom)
      .filter((end) =>
        end / zoom < reach && !parts.some(({ top, bottom }) => top < end - 2 && bottom > end + 2)
      )
      .reduce((best, end) => far(end) < far(best) ? end : best, 1e5);
  }

  #parts(): { part: HTMLElement; top: number; bottom: number }[] {
    const scrolled = this.#document.scrollingElement!.scrollTop;
    return [...this.#document.querySelectorAll<HTMLElement>(PARTS)].flatMap((part) => {
      const { top, bottom, height } = part.getBoundingClientRect();
      return height > 0 ? [{ part, top: top + scrolled, bottom: bottom + scrolled }] : [];
    });
  }
}
