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
import {
  buildTheme,
  readThemeFragment,
  readThemeJson,
  THEME_JSON_LIMIT,
  themePreviewFragment,
  writeThemeJson,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-document.ts';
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
  /** JSON stays in the fragment as the reader edits the theme. */
  readonly json?: boolean;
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

type EarlierCodes = Pick<
  typeof import('../../../packages/cli/src/kernel/domain/ui/ui-preset.ts'),
  'decodeUiPreset'
>;

/**
 * Read a code, a shared link or a theme id. Rejects choices that the CLI cannot reproduce.
 *
 * @param earlier Loads the codec of the codes from before the `ns2_` ones. Only such a code needs it.
 */
export async function readChoice(
  input: string | File,
  themes: readonly string[],
  earlier: () => Promise<EarlierCodes> = () =>
    import('../../../packages/cli/src/kernel/domain/ui/ui-preset.ts'),
): Promise<BuilderChoice> {
  if (typeof input !== 'string') {
    if (input.size > THEME_JSON_LIMIT) throw new Error('Choose a theme file of at most 16 KiB.');
    const { theme, settings } = readThemeJson(await input.text());
    return { theme, settings, complete: true, json: true };
  }
  const url = /^https?:/i.test(input) ? URL.parse(input) : null;
  if (url?.username || url?.password) throw new Error('UI preset URLs cannot contain credentials');
  const fragment = url?.hash ?? input;
  if (fragment.startsWith('#theme=') || input.trimStart().startsWith('{')) {
    const { theme, settings } = fragment.startsWith('#theme=')
      ? readThemeFragment(fragment)
      : readThemeJson(input);
    return { theme, settings, complete: true, json: true };
  }
  const code = url?.searchParams.get('preset') || input;
  if (code.startsWith(THEME_CODE_PREFIX)) return { ...parseThemeCode(code), complete: true };
  const { decodeUiPreset } = await earlier();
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

/** Keep a local preview link in sync with the exact code shown in the builder. */
export function previewHash(code: string): string {
  return themePreviewFragment(buildTheme(code));
}

/** The whole theme as a JSON document. */
export const themeJson = (code: string): string => writeThemeJson(buildTheme(code));

/** Export a single JSON document without contacting a service. */
export function downloadTheme(code: string): void {
  const file = new Blob([themeJson(code)], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = buildTheme(code).theme + '.json';
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
