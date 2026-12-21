import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  type ComponentForms,
  FORM_RULES,
  type FormName,
} from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';

/** Select the real example from the Components screen. Keep the keyboard in the builder. */
const EXAMPLE: Readonly<Record<FormName, string>> = {
  buttons: '.ns-btn',
  fields: '.ns-input',
  checks: '.ns-checkbox',
  switches: '.ns-switch',
  choices: '.ns-radio-group',
  tabs: '.ns-toggle-group',
  badges: '.ns-badge',
  menus: '.ns-menu-items__content',
  dialogs: '.ns-alert-dialog',
  messages: '.ns-inline-notice',
  paging: '.ns-pagination',
  meters: '.ns-progress',
  steps: '.ns-stepper',
  dates: '.ns-calendar',
  avatars: '.ns-avatar',
  empty: '.ns-empty-state',
  focus: '.shop-states .ns-btn',
};

export function showForm(name: string): void {
  if (!Object.hasOwn(EXAMPLE, name)) return;
  const target = document.querySelector('.shop-grid .shop-widget ' + EXAMPLE[name as FormName]);
  if (name === 'focus') target?.setAttribute('data-state', 'focus');
  target?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

let loaded: Promise<void> | undefined;
function loadForms(): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../forms.css', import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => {
      loaded = undefined;
      link.remove();
      reject(new Error('Cannot load the component forms.'));
    };
    document.head.append(link);
  });
}

/** The form sheet follows the component and preset sheets. Only documented attribute values
 * are allowed, including when the preview URL is opened separately from the builder.
 */
async function applyForms(
  root: HTMLElement,
  settings: ComponentForms,
  query?: URLSearchParams,
): Promise<void> {
  root.querySelector('.shop-states .ns-btn[data-state="focus"]')?.removeAttribute('data-state');
  const choices = FORM_RULES.map(({ name, values }) => {
    const value = settings[name] ?? query?.get(name);
    return { name, value: value && values.includes(value) ? value : undefined };
  });
  const active = choices.some((choice) => choice.value);
  if (active) await (loaded ??= loadForms());
  for (const { name, value } of choices) {
    const attr = 'data-form-' + name;
    if (value) root.setAttribute(attr, value);
    else root.removeAttribute(attr);
  }
}

/** Only custom selections need extra font requests. Remove obsolete weights on reset. */
const ownFonts = new Map<string, { link: HTMLLinkElement; loaded: Promise<void> }>();
async function applyFonts(
  fonts: HTMLLinkElement,
  fontIds: readonly string[],
): Promise<void> {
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
  await Promise.all(fontIds.map(loadFont));
  // A reset must restore the preset's original weights, even after visiting other themes.
  for (const [id, { link }] of ownFonts) {
    if (fontIds.includes(id)) continue;
    link.remove();
    ownFonts.delete(id);
  }
}

/** A shared link computes its own colors. An embedded view receives them from the builder. */
export async function applyOverrides(
  root: HTMLElement,
  fonts: HTMLLinkElement,
  preset: string,
  query: URLSearchParams,
  { settings, brandCss, fontIds: localFonts }: {
    settings: ThemeSettings;
    brandCss?: string;
    fontIds?: readonly string[];
  },
): Promise<string> {
  const { css, fontIds = [] } = brandCss !== undefined
    ? { css: brandCss, fontIds: localFonts }
    : Object.keys(settings).length
    ? await (await import('./brand.ts')).brandTheme(preset, settings)
    : { css: '' };
  await Promise.all([
    applyForms(root, settings, brandCss === undefined ? query : undefined),
    applyFonts(fonts, fontIds),
  ]);
  return css;
}
