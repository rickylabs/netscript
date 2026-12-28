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
import { fontsLoaded, isOnScreen, openAsCircle, openElements } from '../reveal.ts';
import { onThemePick, pickedTheme } from '../theme-choice.ts';

export interface ShowOptions {
  /** Only the first piece is there, as in the middle of a reply. */
  readonly part?: boolean;
  /** Open what is new as a circle. */
  readonly opens?: boolean;
}

/** A view opens from its left side, where the code stands. */
const FROM = { x: 0, y: .3 } as const;
/** The sheets of a theme come before this element of the document. */
const THEME_PLACE = '#after-theme';
const AGAIN_MS = 1500;

export class ViewFrame {
  readonly #frame: HTMLIFrameElement;
  /** The document is there, and later its first theme. */
  #loaded = false;
  #ready = false;
  /** One theme is on its way. */
  #busy = false;
  #dark = false;
  /** The sheets of the current theme: its fonts and its tokens. */
  #sheets: readonly HTMLLinkElement[] = [];
  #view = '';
  #part = false;
  readonly #connect: (page: Document) => void;

  /** `connect` gets the document when it is there. */
  constructor(frame: HTMLIFrameElement, connect: (page: Document) => void) {
    this.#frame = frame;
    this.#connect = connect;
    whenNear(frame, () => this.#load());
    onThemePick(() => {
      if (this.#loaded) void this.#showTheme();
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
    const added = this.#update();
    if (!opens || !isOnScreen(this.#frame)) return;
    const { innerWidth, innerHeight } = this.#frame.contentWindow!;
    openElements(added, [innerWidth * FROM.x, innerHeight * FROM.y]);
  }

  get #page(): Document {
    return this.#frame.contentDocument!;
  }

  /** Load the document. A busy server can answer with a page of its own, so ask it once more. */
  #load(again = true): void {
    this.#frame.addEventListener('load', () => {
      if (this.#page.querySelector(THEME_PLACE)) {
        this.#loaded = true;
        void this.#showTheme();
      } else if (again) {
        setTimeout(() => this.#load(false), AGAIN_MS);
      }
    }, { once: true });
    this.#frame.src = this.#frame.dataset.src!;
  }

  /** Show the current view. Returns what was not there before: the view, or pieces of it. */
  #update(): readonly HTMLElement[] {
    const added: HTMLElement[] = [];
    for (const view of this.#page.querySelectorAll<HTMLElement>('[data-view]')) {
      const isNew = view.hidden;
      view.hidden = view.dataset.view !== this.#view;
      const pieces = piecesOf(view);
      const waiting = pieces.filter(({ style }) => style.visibility === 'hidden');
      for (const [index, { style }] of pieces.entries()) {
        style.visibility = this.#part && index > 0 ? 'hidden' : '';
      }
      if (view.hidden) continue;
      added.push(...isNew ? [view] : waiting.filter(({ style }) => !style.visibility));
    }
    return added;
  }

  #showScheme(): void {
    this.#page.documentElement.dataset.scheme = this.#dark ? 'dark' : 'light';
  }

  /** Show the picked theme. A pick on the way there gets its turn when this one is done. */
  async #showTheme(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      let theme: ThemeId;
      do {
        theme = pickedTheme();
        await this.#setTheme(theme);
      } while (theme !== pickedTheme());
    } finally {
      this.#busy = false;
    }
  }

  /** Change the theme. When its files don't load, the one before stays. */
  async #setTheme(theme: ThemeId): Promise<void> {
    const sheets = [`fonts/themes/${theme}.css`, `fresh-ui/presets/${theme}.css`]
      .map((path) => this.#addSheet(path));
    const drop = () => sheets.forEach(({ sheet }) => sheet.remove());
    let presets: PresetCatalog['presets'];
    try {
      [{ presets }] = await Promise.all([
        readJson<PresetCatalog>(this.#address('fresh-ui/presets.json')),
        ...sheets.map(({ loaded }) => loaded),
      ]);
    } catch (error) {
      console.error(error);
      return drop();
    }
    // The window opens with the first theme that is there. Later it skips one nobody wants anymore.
    if (this.#ready && theme !== pickedTheme()) return drop();

    const { id, style, language, flavor, density } = presets.find(({ id }) => id === theme)!;
    const apply = async () => {
      for (const sheet of this.#sheets) sheet.remove();
      this.#sheets = sheets.map(({ sheet }) => sheet);
      for (const sheet of this.#sheets) sheet.media = 'all';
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
    if (this.#ready && isOnScreen(this.#frame)) {
      const at = [this.#frame.contentWindow!.innerWidth / 2, 0] as const;
      return openAsCircle(apply, { at, page: this.#page });
    }
    await apply();
    if (this.#ready) return;
    this.#ready = true;
    this.#update();
    this.#connect(this.#page);
    this.#frame.toggleAttribute('data-on', true);
  }

  /** Load a sheet without using it. The change of the theme then takes no time. */
  #addSheet(path: string): { sheet: HTMLLinkElement; loaded: Promise<void> } {
    const sheet = this.#page.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.media = 'not all';
    const loaded = new Promise<void>((resolve, reject) => {
      sheet.onload = () => resolve();
      sheet.onerror = () => reject(new Error(`${path} did not load.`));
    });
    sheet.href = this.#address(path);
    this.#page.querySelector(THEME_PLACE)!.before(sheet);
    return { sheet, loaded };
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
