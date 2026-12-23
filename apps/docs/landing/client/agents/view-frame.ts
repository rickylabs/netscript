/**
 * The window with the views that a model writes. Its document has all of them as HTML from the
 * build, and the styles of the theme preview. It runs no script, so this page changes it.
 */
import {
  DEFAULT_STYLE,
  type PresetCatalog,
} from '../../../../../tools/docs-site/fresh-ui/catalog.ts';
import { onScheme } from '../../../client/theme.ts';
import type { ThemeId } from '../../data/themes.ts';
import { readJson } from '../files.ts';
import { whenNear } from '../motion.ts';
import { fontsLoaded, isOnScreen, openAsCircle } from '../reveal.ts';
import { onThemePick, pickedTheme } from '../theme-choice.ts';

export interface ShowOptions {
  /** Only the first piece is there, as in the middle of a reply. */
  readonly part?: boolean;
  /** Open what is new as a circle. */
  readonly opens?: boolean;
}

/** A view opens from its left side, where the code stands. */
const FROM = { x: 0, y: .3 } as const;

export class ViewFrame {
  readonly #frame: HTMLIFrameElement;
  #ready = false;
  #dark = false;
  /** The sheets of the current theme: its fonts and its tokens. */
  #sheets: readonly HTMLLinkElement[] = [];
  #view = '';
  #part = false;

  /** `connect` gets the document when it is there. */
  constructor(frame: HTMLIFrameElement, connect: (page: Document) => void) {
    this.#frame = frame;
    whenNear(frame, () => {
      frame.addEventListener('load', () => void this.#start(connect), { once: true });
      frame.src = frame.dataset.src!;
    });
    onThemePick((theme) => {
      if (this.#ready) void this.#setTheme(theme);
    });
    onScheme((dark) => {
      this.#dark = dark;
      if (this.#ready) this.#showScheme();
    });
  }

  /** Show a view, or nothing with an empty name. */
  show(view: string, { part = false, opens = false }: ShowOptions = {}): void {
    this.#view = view;
    this.#part = part;
    if (!this.#ready) return;
    if (!opens || !isOnScreen(this.#frame)) return this.#update();
    const { innerWidth, innerHeight } = this.#frame.contentWindow!;
    const at = [innerWidth * FROM.x, innerHeight * FROM.y] as const;
    void openAsCircle(this.#page, () => this.#update(), { at });
  }

  async #start(connect: (page: Document) => void): Promise<void> {
    // The reader can pick another theme before the files of the first one are there.
    let theme: ThemeId;
    do {
      theme = pickedTheme();
      await this.#setTheme(theme);
    } while (theme !== pickedTheme());
    this.#ready = true;
    this.#update();
    connect(this.#page);
    this.#frame.toggleAttribute('data-on', true);
  }

  get #page(): Document {
    return this.#frame.contentDocument!;
  }

  #update(): void {
    for (const view of this.#page.querySelectorAll<HTMLElement>('[data-view]')) {
      view.hidden = view.dataset.view !== this.#view;
      for (const [index, piece] of piecesOf(view).entries()) {
        piece.style.visibility = this.#part && index > 0 ? 'hidden' : '';
      }
    }
  }

  #showScheme(): void {
    this.#page.documentElement.dataset.scheme = this.#dark ? 'dark' : 'light';
  }

  /** Show a theme, unless the reader has picked another one by the time its files are there. */
  async #setTheme(theme: ThemeId): Promise<void> {
    const [{ presets }, ...sheets] = await Promise.all([
      readJson<PresetCatalog>(this.#address('fresh-ui/presets.json')),
      this.#loadSheet(`fonts/themes/${theme}.css`),
      this.#loadSheet(`fresh-ui/presets/${theme}.css`),
    ]);
    const { id, style, language, flavor, density } = presets.find(({ id }) => id === theme)!;
    const apply = async () => {
      if (theme !== pickedTheme()) return sheets.forEach((sheet) => sheet.remove());
      for (const sheet of this.#sheets) sheet.remove();
      for (const sheet of sheets) sheet.media = 'all';
      this.#sheets = sheets;
      Object.assign(this.#page.documentElement.dataset, {
        preset: id,
        componentStyle: style ?? DEFAULT_STYLE,
        theme: language,
        flavor: flavor ?? '',
        density: density.toLowerCase(),
      });
      this.#showScheme();
      await fontsLoaded(this.#page);
    };
    if (!this.#ready || !isOnScreen(this.#frame)) return apply();
    const { innerWidth } = this.#frame.contentWindow!;
    await openAsCircle(this.#page, apply, { at: [innerWidth / 2, 0] });
  }

  /** Load a sheet without using it. The change of the theme then takes no time. */
  #loadSheet(path: string): Promise<HTMLLinkElement> {
    const sheet = this.#page.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.media = 'not all';
    return new Promise((resolve, reject) => {
      sheet.onload = () => resolve(sheet);
      sheet.onerror = () => {
        sheet.remove();
        reject(new Error(`${path} did not load.`));
      };
      sheet.href = this.#address(path);
      this.#page.querySelector('#after-theme')!.before(sheet);
    });
  }

  #address(path: string): string {
    return new URL(`../assets/${path}`, this.#page.baseURI).href;
  }
}

/** The pieces of a view, below the elements that only wrap one other element. */
function piecesOf(view: HTMLElement): HTMLElement[] {
  let element: Element = view;
  while (element.children.length === 1) element = element.children[0];
  return [...element.children] as HTMLElement[];
}
