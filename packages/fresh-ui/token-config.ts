/**
 * Lightweight token file and preset metadata, without the compiler or source documents.
 *
 * @example
 * ```ts
 * import { APP_TOKEN_FILES } from '@netscript/fresh-ui/token-config';
 * console.log(APP_TOKEN_FILES);
 * ```
 * @module
 */
export {
  APP_TOKEN_FILES,
  GUEST_TOKEN_FILES,
  PREVIEW_TOKEN_FILES,
} from './src/tokens/domain/token-output.ts';
export { TOKEN_PRESETS } from './src/tokens/domain/token-presets.ts';
export {
  TOKEN_DENSITIES,
  TOKEN_SCHEMES,
  type TokenDensity,
  type TokenPreset,
  type TokenScheme,
} from './src/tokens/domain/token-contract.ts';
export {
  MCP_UI_STYLE_VARIABLE_KEYS,
  type McpUiHostStylesBundle,
  type McpUiPresetStyles,
  type McpUiResolvedHostStyles,
  type McpUiStyleVariableKey,
  type McpUiStyleVariables,
} from './src/tokens/guest/mcp-ui-style-keys.ts';
export { resolveMcpUiHostStyles } from './src/tokens/guest/resolve-mcp-ui-styles.ts';
export {
  BRAND_RADIUS_PRESETS,
  type BrandRadiusPreset,
  isThemeGray,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeGrayName,
  type ThemeGroundPreset,
  type ThemeTintLevel,
} from './src/tokens/theme/theme-contract.ts';
export {
  type CatalogFont,
  catalogFontImportUrl,
  closestFontWeight,
  findCatalogFont,
  findCatalogFontByFamily,
  FONT_CATALOG,
  FONT_KINDS,
  type FontKind,
  formatCatalogFontStack,
  loadedFontWeights,
  TEXT_FONT_IDS,
  THEME_FONT_IDS,
} from './src/tokens/theme/font-catalog.ts';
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
