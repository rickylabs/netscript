/**
 * Theme codes for the builder. The format and its checks are the ones of the CLI.
 *
 * The page holds the code of every theme, so this module loads with the first own setting or with
 * a code that has one. The codec of the earlier `ns1_` codes loads only for such a code.
 *
 * @module
 */
import {
  formatThemeCode,
  parseThemeCode,
  THEME_CODE_PREFIX,
  type ThemeSettings,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { tokenPreset } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { DEFAULT_ICON_LIBRARY, DEFAULT_STYLE } from './catalog.ts';

/** What a code, a shared link or a theme id selects in the builder. */
export interface BuilderChoice {
  readonly theme: string;
  readonly settings: ThemeSettings;
  /**
   * A theme code is the whole look. An earlier code or a theme id says nothing about the colors, so
   * they stay. `settings` then has only what the input names, also when it is the default.
   */
  readonly complete: boolean;
}

/** A choice with own settings: its code, and what `ui:apply` records in `components.json`. */
export function writeChoice(
  theme: string,
  { icons, ...brand }: ThemeSettings,
): { readonly code: string; readonly config: string } {
  const settings = Object.entries(brand).map((pair) => `"${pair.join('": "')}"`).join(', ');
  return {
    code: formatThemeCode({ theme, settings: { ...brand, icons } }),
    config: (icons === DEFAULT_ICON_LIBRARY ? '' : `, "iconLibrary": "${icons}"`) +
      (settings && `, "settings": { ${settings} }`),
  };
}

/** Read a code, a shared link or a theme id. Rejects choices that the CLI cannot reproduce. */
export async function readChoice(
  input: string,
  themes: readonly string[],
): Promise<BuilderChoice> {
  const code = /^https?:/i.test(input) && URL.parse(input)?.searchParams.get('preset') || input;
  if (code.startsWith(THEME_CODE_PREFIX)) return { ...parseThemeCode(code), complete: true };
  const { decodeUiPreset } = await import(
    '../../../packages/cli/src/kernel/domain/ui/ui-preset.ts'
  );
  const preset = decodeUiPreset(code);
  if (preset.version !== 1 || !preset.theme || !themes.includes(preset.theme)) {
    throw new Error('Choose a shipped theme preset.');
  }
  const { theme, style, font, iconLibrary: icons } = preset;
  if (style && style !== (tokenPreset(theme).style ?? DEFAULT_STYLE)) {
    throw new Error('Choose the component style supplied by this theme.');
  }
  if (font) throw new Error('This builder uses the fonts supplied by each preset.');
  // Writing the code checks the icon set.
  formatThemeCode({ theme, settings: { icons } });
  return { theme, settings: icons ? { icons } : {}, complete: false };
}
