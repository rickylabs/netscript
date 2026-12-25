import {
  FRESH_UI_REGISTRY_CONTENT as files,
  freshUiRegistryJson,
  freshUiRegistryManifest,
} from '../../registry.ts';
import { tokenPreset } from '../tokens/domain/token-presets.ts';
import { generateBrandTheme } from '../tokens/theme/brand-theme.ts';
import { componentForms, type FormName } from '../tokens/theme/component-forms.ts';
import { buildTheme } from '../tokens/theme/theme-document.ts';
import type { RegistryCssOptions } from './css-options.ts';
import { selectCss } from './select-css.ts';
import { getStyleSheets } from './style-sheets.ts';

// A form can span several components. Install it after their own sheets, as ui:apply does.
const FORM_COMPONENTS: Record<FormName, readonly string[]> = {
  buttons: ['button'],
  fields: ['form-control-styles', 'input-group', 'search', 'form-field', 'label'],
  checks: ['checkbox', 'radio-group'],
  switches: ['switch'],
  choices: ['radio-group'],
  tabs: ['tabs', 'toggle-group'],
  badges: ['badge'],
  menus: ['menu-items', 'command-palette', 'combobox'],
  dialogs: ['dialog', 'alert-dialog', 'desktop-dialog'],
  messages: ['alert', 'inline-notice', 'toast', 'notification-styles'],
  paging: ['pagination'],
  meters: ['progress'],
  steps: ['stepper'],
  dates: ['calendar', 'date-picker'],
  avatars: ['avatar'],
  empty: ['empty-state'],
  focus: [],
};

function asset(path: string): string {
  const text = files[path];
  if (text === undefined) throw new Error('Missing registry stylesheet: ' + path);
  return text;
}

/**
 * Build CSS for a single preset, including copied dependencies, both schemes and live state rules.
 * Use the preset's language and flavor on the page, as recorded in theme-preset.json.
 */
export function buildRegistryCss(options: RegistryCssOptions): string {
  const { theme, settings } = buildTheme(options.theme);
  const preset = tokenPreset(theme);
  const style = freshUiRegistryJson.items.find(({ name }) => name === preset.style);
  const sheets = style ? getStyleSheets(style) : {};
  const items = new Map(freshUiRegistryManifest.items.map((item) => [item.name, item]));
  const used = new Set<string>();
  const sources = new Map<string, string>();
  function add(name: string): void {
    // Theme previews are separate development assets, never part of the active theme.
    if (used.has(name) || name === 'theme-seed' || name === 'theme-previews') return;
    used.add(name);
    // These namespaces are supplied by the interactive entry point. They have no copied TSX.
    if (name === 'code-block') add('tabs');
    // A submenu is a popover inside a menu.
    if (name === 'menu-items') add('popover');
    if (name === 'tabs') return add('layout-objects');
    if (name === 'tooltip' || name === 'popover') return add('floating-styles');
    if (name === 'dialog') add('floating-styles');
    if (name === 'sheet' || name === 'dialog') return add('sheet-styles');
    if (name === 'combobox') return;
    const item = items.get(name);
    if (!item || item.kind === 'theme' || item.name.startsWith('style-')) {
      throw new Error('Unknown registry component: ' + name);
    }
    for (const dependency of item.registryDependencies ?? []) add(dependency);
    for (const { source } of item.files) {
      if (source.endsWith('.css')) sources.set(source, name);
    }
    if (sheets[name]) sources.set(sheets[name].replace(/^packages\/fresh-ui\//, ''), name);
  }
  options.components.forEach(add);
  const forms = componentForms(settings);
  for (const key of Object.keys(forms).sort() as FormName[]) {
    if (key === 'focus' ? used.size > 0 : FORM_COMPONENTS[key].some((name) => used.has(name))) {
      sources.set(`registry/forms/${key}/${forms[key]}.css`, key);
    }
  }
  const existingCss = asset(`registry/theme/presets/${theme}.css`);
  const brand = Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      key.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()),
      value,
    ]),
  );
  const tokens = Object.keys(settings).length
    ? generateBrandTheme({ existingCss, preset: theme, ...brand }).css
    : existingCss;
  return selectCss(preset, options, used, [
    { name: 'tokens', css: tokens },
    ...[...sources].map(([path, name]) => ({ name, css: asset(path) })),
  ]);
}
