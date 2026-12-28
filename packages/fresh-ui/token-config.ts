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
  radiusToCorners,
  THEME_AREA_NAMES,
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeAreaName,
  type ThemeAreaSurface,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeErrorPalette,
  type ThemeGrayName,
  type ThemeGroundPreset,
  type ThemeInitialScheme,
  type ThemeLinePreset,
  type ThemeShadowPreset,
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
  CHART_RULES,
  type ChartChoices,
  type ChartSettings,
  chartSettings,
} from './src/tokens/theme/chart-settings.ts';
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
  COMPONENT_FORMS,
  type ComponentForms,
  componentForms,
  FORM_NAMES,
  type FormName,
} from './src/tokens/theme/component-forms.ts';
