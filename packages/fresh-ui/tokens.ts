/**
 * DTCG 2025.10 token building for CLI and design tooling. Not a browser import.
 *
 * @example
 * ```ts
 * import { buildTokens } from '@netscript/fresh-ui/tokens';
 * const build = await buildTokens({ preset: 'studio-utility' });
 * console.log(build.files['tokens.css']);
 * ```
 * @module
 */
export { buildTokens } from './src/tokens/adapters/style-dictionary.ts';
export { defaultTokenSources } from './src/tokens/adapters/default-token-sources.ts';
export type { TokenSources } from './src/tokens/domain/resolve-tokens.ts';
export {
  APP_TOKEN_FILES,
  GUEST_TOKEN_FILES,
  PREVIEW_TOKEN_FILES,
} from './src/tokens/domain/token-output.ts';
export type {
  BuiltToken,
  ExportedToken,
  TokenBuildOptions,
  TokenBuildResult,
  TokenContextOutput,
} from './src/tokens/domain/token-output.ts';
export type {
  DesignToken,
  ResolverSource,
  TokenDensity,
  TokenDerivation,
  TokenDocument,
  TokenMetadata,
  TokenMixDerivation,
  TokenPreset,
  TokenResolver,
  TokenScheme,
  TokenShadowDerivation,
  TokenValue,
} from './src/tokens/domain/token-contract.ts';
export type { ChartSettings } from './src/tokens/theme/chart-settings.ts';
export { TOKEN_PRESETS } from './src/tokens/domain/token-presets.ts';
export { TOKEN_DENSITIES, TOKEN_SCHEMES } from './src/tokens/domain/token-contract.ts';

export { figmaTokenSources } from './src/tokens/adapters/figma/figma-token-sources.ts';
export type { FigmaCollection, FigmaVariable } from './src/tokens/domain/token-contract.ts';
export {
  exportFigmaTokenBundle,
  importFigmaTokenBundle,
} from './src/tokens/adapters/figma/figma-round-trip.ts';
export type { FigmaTokenBundle } from './src/tokens/domain/figma/figma-token-bundle.ts';
export { assertFigmaTokenNames } from './src/tokens/adapters/figma/figma-token-names.ts';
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
  BRAND_RADIUS_PRESETS,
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
} from './src/tokens/theme/theme-contract.ts';
export type {
  BrandColorAdjustment,
  BrandRadiusPreset,
  BrandThemeInput,
  BrandThemeResult,
  CheckTokensCssContrastOptions,
  CssContrastFailure,
  CssContrastMeasurement,
  CssTokenContrastReport,
  CssTokenScheme,
  ManagedTokensMergeResult,
  RebuiltTokensPreserveResult,
  ThemeAreaName,
  ThemeAreaSurface,
  ThemeBorderPreset,
  ThemeCornerPreset,
  ThemeDensityPreset,
  ThemeErrorPalette,
  ThemeGrayName,
  ThemeGroundPreset,
  ThemeInitialScheme,
  ThemeLinePreset,
  ThemeShadowPreset,
  ThemeTintLevel,
} from './src/tokens/theme/theme-contract.ts';
export {
  assertTokensCssContrast,
  checkTokensCssContrast,
} from './src/tokens/theme/css-contrast.ts';
export { generateBrandTheme, stripBrandThemeBlock } from './src/tokens/theme/brand-theme.ts';
export { mergeManagedTokensCss } from './src/tokens/theme/managed-tokens.ts';
export { preserveRebuiltTokensCss } from './src/tokens/theme/rebuild-tokens.ts';
