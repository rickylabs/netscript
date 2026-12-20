/**
 * Portable Fresh UI theme documents and their compact preset codes.
 *
 * @example
 * ```ts
 * import { buildTheme, writeThemeJson } from '@netscript/fresh-ui/theme';
 * console.log(writeThemeJson(buildTheme('studio-cloud', { icons: 'sharp' })));
 * ```
 * @module
 */
export {
  formatThemeCode,
  parseThemeCode,
  THEME_CODE_MAX_LENGTH,
  THEME_CODE_PREFIX,
  THEME_SETTINGS,
  type ThemeChoice,
  ThemeCodeError,
  type ThemeSettingName,
  type ThemeSettingRule,
  type ThemeSettings,
} from './src/tokens/theme/theme-code.ts';
export {
  buildTheme,
  listThemeDocuments,
  parseThemeDocument,
  readThemeFragment,
  readThemeJson,
  THEME_BUILDER_URL,
  THEME_JSON_LIMIT,
  type ThemeDocument,
  themeDocumentSchema,
  themePreviewFragment,
  themeSettingsSchema,
  writeThemeJson,
} from './src/tokens/theme/theme-document.ts';
