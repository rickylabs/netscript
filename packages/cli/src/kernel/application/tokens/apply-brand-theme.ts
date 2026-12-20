import {
  BRAND_RADIUS_PRESETS,
  type BrandRadiusPreset,
  findCatalogFont,
  isThemeGray,
  radiusToCorners,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_FONT_IDS,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeGroundPreset,
  type ThemeLinePreset,
  type ThemeShadowPreset,
  type ThemeTintLevel,
  TOKEN_PRESETS,
} from '@netscript/fresh-ui/token-config';
import type { BrandThemeResult } from '@netscript/fresh-ui/tokens';
import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import type { UiConfig, UiThemeSettings } from '../../domain/ui/ui-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { createPathContainment } from '../paths/path-containment.ts';
import { readUiConfig, writeUiConfig } from '../ui/v2/config-lock.ts';
import { planUiWrites } from '../ui/v2/ui-write-plan.ts';
import { assertTokenApp, resolveRecordedAppPreset } from './token-files.ts';

/** Collaborators for applying brand theme knobs to a Fresh application. */
export interface ApplyBrandThemeDependencies {
  readonly fs: FileSystemPort;
  readonly tokenEngine?: TokenEnginePort;
  readonly paths?: UiRegistryPathPort;
}

/** Brand settings for `netscript ui:theme`. */
export interface ApplyBrandThemeInput {
  readonly root: string;
  readonly primary?: string;
  readonly primaryDark?: string;
  readonly gray?: string;
  readonly tint?: ThemeTintLevel;
  readonly ground?: ThemeGroundPreset;
  readonly body?: string;
  readonly heading?: string;
  readonly labelFont?: string;
  readonly numberFont?: string;
  readonly corners?: ThemeCornerPreset;
  readonly cardCorners?: ThemeCornerPreset;
  readonly buttonCorners?: ThemeCornerPreset;
  readonly fieldCorners?: ThemeCornerPreset;
  readonly density?: ThemeDensityPreset;
  readonly shadows?: ThemeShadowPreset;
  readonly borders?: ThemeBorderPreset;
  readonly lines?: ThemeLinePreset;
  readonly radius?: BrandRadiusPreset;
  readonly font?: string;
  /** Start from the theme instead of the settings that the app already has. */
  readonly reset?: boolean;
  readonly dryRun?: boolean;
}

/** Validated outcome of `applyBrandTheme`. */
export interface ApplyBrandThemeResult {
  readonly target: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  /** Every setting that the app has now. */
  readonly settings: UiThemeSettings;
  /** The settings of earlier runs that this run kept. */
  readonly kept: readonly string[];
  /** The stylesheet had brand settings without a record, and this run replaced them. */
  readonly replacedUnrecorded: boolean;
  /** What is still to do in the app. */
  readonly warnings: readonly string[];
  readonly brand: BrandThemeResult;
}

/** Validate a CLI `--gray` argument against Fresh UI's gray families and `hue-0`..`hue-359`. */
export function parseBrandGrayPreset(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (isThemeGray(normalized)) return normalized;
  throw new Error(
    `Invalid --gray "${value}": expected one of ${
      THEME_GRAY_NAMES.join(', ')
    }, or hue-0 to hue-359.`,
  );
}

/** Validate a CLI `--tint` argument against Fresh UI's tint levels. */
export function parseBrandTintPreset(value: string): ThemeTintLevel {
  const normalized = value.trim().toLowerCase();
  if ((THEME_TINT_LEVELS as readonly string[]).includes(normalized)) {
    return normalized as ThemeTintLevel;
  }
  throw new Error(
    `Invalid --tint "${value}": expected one of ${THEME_TINT_LEVELS.join(', ')}.`,
  );
}

/** Validate a CLI `--ground` argument against Fresh UI's ground presets. */
export function parseBrandGroundPreset(value: string): ThemeGroundPreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_GROUND_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeGroundPreset;
  }
  throw new Error(
    `Invalid --ground "${value}": expected one of ${THEME_GROUND_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI `--radius` argument against Fresh UI's canonical radius presets. */
export function parseBrandRadiusPreset(value: string): BrandRadiusPreset {
  if ((BRAND_RADIUS_PRESETS as readonly string[]).includes(value)) {
    return value as BrandRadiusPreset;
  }
  throw new Error(
    `Invalid --radius "${value}": expected one of ${BRAND_RADIUS_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI corner argument (`--corners`, `--card-corners`, `--button-corners`, `--field-corners`). */
export function parseBrandCornerPreset(
  value: string,
  option: '--corners' | '--card-corners' | '--button-corners' | '--field-corners' = '--corners',
): ThemeCornerPreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_CORNER_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeCornerPreset;
  }
  throw new Error(
    `Invalid ${option} "${value}": expected one of ${THEME_CORNER_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI `--density` argument against Fresh UI's density presets. */
export function parseBrandDensityPreset(value: string): ThemeDensityPreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_DENSITY_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeDensityPreset;
  }
  throw new Error(
    `Invalid --density "${value}": expected one of ${THEME_DENSITY_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI `--shadows` argument against Fresh UI's shadow presets. */
export function parseBrandShadowPreset(value: string): ThemeShadowPreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_SHADOW_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeShadowPreset;
  }
  throw new Error(
    `Invalid --shadows "${value}": expected one of ${THEME_SHADOW_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI `--borders` argument against Fresh UI's border-width presets. */
export function parseBrandBorderPreset(value: string): ThemeBorderPreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_BORDER_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeBorderPreset;
  }
  throw new Error(
    `Invalid --borders "${value}": expected one of ${THEME_BORDER_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI `--lines` argument against Fresh UI's line-contrast presets. */
export function parseBrandLinePreset(value: string): ThemeLinePreset {
  const normalized = value.trim().toLowerCase();
  if ((THEME_LINE_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeLinePreset;
  }
  throw new Error(
    `Invalid --lines "${value}": expected one of ${THEME_LINE_PRESETS.join(', ')}.`,
  );
}

/** Validate a CLI font argument (`--body`, `--heading`, `--label-font`, `--number-font`) against Fresh UI's catalog. */
export function parseBrandFontPreset(
  value: string,
  option: '--body' | '--heading' | '--label-font' | '--number-font',
): string {
  const found = findCatalogFont(value);
  if (found) return found.id;
  throw new Error(
    `Invalid ${option} "${value}": expected one of ${THEME_FONT_IDS.join(', ')}.`,
  );
}

/** The app's own theme settings, and its stylesheet without the block that they wrote. */
export interface AppThemeState {
  /** Absent when the app records none, also for the block of an earlier `ui:theme`. */
  readonly settings?: UiThemeSettings;
  /** Absent when the stylesheet has no complete brand block. */
  readonly themeCss?: string;
}

/** Read the app's own theme settings. They count only while their block is in the stylesheet. */
export async function readAppThemeState(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<AppThemeState> {
  const project = await createPathContainment(root, { fs });
  const { path } = await project.resolve(`${config.aliases.assets}/tokens.css`);
  const css = await fs.exists(path) ? await fs.readFile(path) : '';
  if (!css.includes('netscript:brand-theme')) return {};
  const { stripBrandThemeBlock } = await import('@netscript/fresh-ui/tokens');
  try {
    const themeCss = stripBrandThemeBlock(css);
    // The name alone, for example in a comment, is not a block.
    if (themeCss === css) return {};
    const recorded = Object.keys(config.settings ?? {}).length > 0;
    return { themeCss, ...(recorded ? { settings: config.settings } : {}) };
  } catch {
    // The token build reports incomplete markers, and --force replaces them.
    return {};
  }
}

/**
 * Write the brand block for a complete set of settings. Returns the settings with their resolved
 * values, so that the record and a theme code give the same stylesheet again.
 */
export async function writeBrandTheme(
  root: string,
  config: UiConfig,
  wanted: UiThemeSettings,
  { fs, tokenEngine }: ApplyBrandThemeDependencies,
): Promise<Pick<ApplyBrandThemeResult, 'target' | 'changed' | 'settings' | 'warnings' | 'brand'>> {
  const project = await createPathContainment(root, { fs });
  const target = `${config.aliases.assets}/tokens.css`;
  const { path } = await project.resolve(target);
  if (!await fs.exists(path)) {
    throw new Error(
      `Missing ${target}. Run \`netscript ui:init\` or \`netscript tokens build\` first.`,
    );
  }
  const preset = await resolveRecordedAppPreset(root, fs, project, config.aliases.assets);
  const existingCss = await fs.readFile(path);
  const brandInput = {
    existingCss,
    ...(preset ? { preset } : {}),
    primary: wanted.primary,
    primaryDark: wanted['primary-dark'],
    gray: wanted.gray,
    tint: wanted.tint,
    ground: wanted.ground,
    body: wanted.body,
    heading: wanted.heading,
    labelFont: wanted['label-font'],
    numberFont: wanted['number-font'],
    corners: wanted.corners,
    cardCorners: wanted['card-corners'],
    buttonCorners: wanted['button-corners'],
    fieldCorners: wanted['field-corners'],
    density: wanted.density,
    shadows: wanted.shadows,
    borders: wanted.borders,
    lines: wanted.lines,
    ...(wanted.corners === undefined && wanted.radius ? { radius: wanted.radius } : {}),
    font: wanted.font,
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const cssChanged = brand.css !== existingCss;
  if (cssChanged) await fs.writeFile(path, brand.css);

  const { path: presetPath } = await project.resolve(
    `${config.aliases.assets}/${TOKEN_PRESET_FILE}`,
  );
  let presetChanged = false;
  if (await fs.exists(presetPath)) {
    const parsed = JSON.parse(await fs.readFile(presetPath)) as Record<string, unknown>;
    const { fontImports: _earlierFonts, ...recorded } = parsed;
    const { fontImports } = brand;
    const next: Record<string, unknown> = {
      ...recorded,
      ...(fontImports ? { fontImports } : {}),
    };
    const presetMeta = typeof recorded.id === 'string'
      ? TOKEN_PRESETS.find((entry) => entry.id === recorded.id)
      : undefined;
    if (brand.density) {
      if ('density' in next || presetMeta) next.density = brand.density;
    } else if (presetMeta && 'density' in next && next.density !== presetMeta.density) {
      next.density = presetMeta.density;
    }
    presetChanged = JSON.stringify(parsed) !== JSON.stringify(next);
    if (presetChanged) {
      await fs.writeFile(presetPath, `${JSON.stringify(next, null, 2)}\n`);
    }
  }
  const { path: loader } = await project.resolve(`${config.aliases.lib}/theme.ts`);
  const loadsFonts = !brand.fontImports || !await fs.exists(loader) ||
    (await fs.readFile(loader)).includes('.fontImports ??');

  return {
    target,
    changed: cssChanged || presetChanged,
    warnings: loadsFonts ? [] : [
      `${config.aliases.lib}/theme.ts does not load the chosen fonts. In appTheme(), write: fontImports: (configured as { fontImports?: string[] }).fontImports ?? themeFontImports(configured.id),`,
    ],
    settings: {
      ...(wanted.primary ? { primary: brand.lightPrimary } : {}),
      ...(wanted['primary-dark'] ? { 'primary-dark': brand.darkPrimary } : {}),
      ...(brand.gray ? { gray: brand.gray } : {}),
      ...(brand.tint && brand.tint !== 'medium' ? { tint: brand.tint } : {}),
      ...(brand.ground ? { ground: brand.ground } : {}),
      ...(brand.body ? { body: brand.body } : {}),
      ...(brand.heading ? { heading: brand.heading } : {}),
      ...(brand.labelFont ? { 'label-font': brand.labelFont } : {}),
      ...(brand.numberFont ? { 'number-font': brand.numberFont } : {}),
      ...(brand.corners ? { corners: brand.corners } : {}),
      ...(brand.cardCorners ? { 'card-corners': brand.cardCorners } : {}),
      ...(brand.buttonCorners ? { 'button-corners': brand.buttonCorners } : {}),
      ...(brand.fieldCorners ? { 'field-corners': brand.fieldCorners } : {}),
      ...(brand.density ? { density: brand.density } : {}),
      ...(brand.shadows ? { shadows: brand.shadows } : {}),
      ...(brand.borders ? { borders: brand.borders } : {}),
      ...(brand.lines ? { lines: brand.lines } : {}),
      ...(brand.font ? { font: brand.font } : {}),
    },
    brand,
  };
}

/**
 * Apply the settings of `ui:theme` to an application's `assets/tokens.css`, together with the ones
 * of earlier runs. Every other token stays. Roles that would miss their WCAG AA contrast take the
 * closest passing shade before any write. `assets/theme-preset.json` gets the addresses of the
 * chosen fonts, and `components.json` records the settings. Never adds a theme item or changes
 * other files.
 */
export async function applyBrandTheme(
  input: ApplyBrandThemeInput,
  dependencies: ApplyBrandThemeDependencies,
): Promise<ApplyBrandThemeResult> {
  if (
    input.primary === undefined && input.primaryDark === undefined &&
    input.gray === undefined && input.tint === undefined && input.ground === undefined &&
    input.body === undefined && input.heading === undefined &&
    input.labelFont === undefined && input.numberFont === undefined &&
    input.corners === undefined && input.cardCorners === undefined &&
    input.buttonCorners === undefined && input.fieldCorners === undefined &&
    input.density === undefined && input.shadows === undefined &&
    input.borders === undefined && input.lines === undefined &&
    input.radius === undefined && input.font === undefined && !input.reset
  ) {
    throw new Error(
      'Specify at least one setting: --primary <color>, --primary-dark <color>, --gray <family|hue-N>, --tint low|medium|high, --ground white|soft|tinted|paper|deep, --body <font>, --heading <font>, --label-font <font>, --number-font <font>, --corners sharp|small|medium|large|round, --card-corners, --button-corners, --field-corners, --density dense|compact|comfortable|chunky|airy, --shadows none|menus|soft|float|deep|offset|block, --borders thin|medium|thick, --lines quiet|clear|ink, --radius sharp|default|soft, or --font <family>. --reset goes back to the theme.',
    );
  }
  if (input.font !== undefined && input.body !== undefined) {
    throw new Error(
      'Use --body for a font of the catalog or --font for another font, not both.',
    );
  }
  if (input.corners !== undefined && input.radius !== undefined) {
    throw new Error('Use --corners or --radius, not both.');
  }
  const gray = input.gray !== undefined ? parseBrandGrayPreset(input.gray) : undefined;
  const tint = input.tint !== undefined ? parseBrandTintPreset(input.tint) : undefined;
  const ground = input.ground !== undefined ? parseBrandGroundPreset(input.ground) : undefined;
  const body = input.body !== undefined ? parseBrandFontPreset(input.body, '--body') : undefined;
  const heading = input.heading !== undefined
    ? parseBrandFontPreset(input.heading, '--heading')
    : undefined;
  const labelFont = input.labelFont !== undefined
    ? parseBrandFontPreset(input.labelFont, '--label-font')
    : undefined;
  const numberFont = input.numberFont !== undefined
    ? parseBrandFontPreset(input.numberFont, '--number-font')
    : undefined;
  const corners = input.corners !== undefined
    ? parseBrandCornerPreset(input.corners, '--corners')
    : undefined;
  const cardCorners = input.cardCorners !== undefined
    ? parseBrandCornerPreset(input.cardCorners, '--card-corners')
    : undefined;
  const buttonCorners = input.buttonCorners !== undefined
    ? parseBrandCornerPreset(input.buttonCorners, '--button-corners')
    : undefined;
  const fieldCorners = input.fieldCorners !== undefined
    ? parseBrandCornerPreset(input.fieldCorners, '--field-corners')
    : undefined;
  const density = input.density !== undefined ? parseBrandDensityPreset(input.density) : undefined;
  const shadows = input.shadows !== undefined ? parseBrandShadowPreset(input.shadows) : undefined;
  const borders = input.borders !== undefined ? parseBrandBorderPreset(input.borders) : undefined;
  const lines = input.lines !== undefined ? parseBrandLinePreset(input.lines) : undefined;
  if (input.radius !== undefined) {
    parseBrandRadiusPreset(input.radius);
  }

  const { fs } = dependencies;
  await assertTokenApp(input.root, fs);
  const config = await readUiConfig(input.root, fs);
  const state = input.reset ? {} : await readAppThemeState(input.root, config, fs);
  const {
    font: earlierFont,
    body: earlierBody,
    radius: earlierRadius,
    corners: earlierCorners,
    ...others
  } = state.settings ?? {};
  // --font and --body set the same font, so the new one takes the place of the other.
  // Legacy `radius` in components.json is read as `corners`.
  const normalizedEarlierCorners = earlierCorners ??
    (earlierRadius ? radiusToCorners(earlierRadius) : undefined);
  const earlier: UiThemeSettings = {
    ...others,
    ...(normalizedEarlierCorners && corners === undefined && input.radius === undefined
      ? { corners: normalizedEarlierCorners }
      : {}),
    ...(earlierFont && !input.body ? { font: earlierFont } : {}),
    ...(earlierBody && !input.font ? { body: earlierBody } : {}),
  };
  const given = Object.entries({
    primary: input.primary,
    'primary-dark': input.primaryDark,
    gray,
    tint,
    ground,
    body,
    heading,
    'label-font': labelFont,
    'number-font': numberFont,
    corners,
    'card-corners': cardCorners,
    'button-corners': buttonCorners,
    'field-corners': fieldCorners,
    density,
    shadows,
    borders,
    lines,
    radius: input.radius,
    font: input.font,
  }).filter(([, value]) => value !== undefined);

  const plan = planUiWrites(input.root, fs);
  const result = await writeBrandTheme(
    input.root,
    config,
    { ...earlier, ...Object.fromEntries(given) },
    { ...dependencies, fs: plan.fs },
  );
  const dryRun = Boolean(input.dryRun);
  if (!dryRun) {
    await writeUiConfig(input.root, { ...config, settings: result.settings }, plan.fs);
    await plan.commit(dependencies.paths);
  }
  const kept = Object.keys(earlier).filter((name) => !given.some(([key]) => key === name));
  const replacedUnrecorded = state.themeCss !== undefined && !state.settings;
  return { ...result, dryRun, kept, replacedUnrecorded };
}
