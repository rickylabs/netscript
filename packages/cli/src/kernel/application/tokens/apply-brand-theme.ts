import {
  chartChoices,
  iconLibrary,
  parseChartOptions,
  stageRuntimeSettings,
} from './runtime-settings.ts';
import {
  BRAND_RADIUS_PRESETS,
  type BrandRadiusPreset,
  findCatalogFont,
  isThemeGray,
  TEXT_FONT_IDS,
  THEME_FONT_IDS,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeGroundPreset,
  type ThemeTintLevel,
} from '@netscript/fresh-ui/token-config';
import type { BrandThemeResult } from '@netscript/fresh-ui/tokens';
import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import {
  UI_DEFAULT_ICON_LIBRARY,
  type UiConfig,
  type UiThemeSettings,
} from '../../domain/ui/ui-config.ts';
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
  readonly icons?: string;
  readonly chart?: readonly string[];
  readonly radius?: BrandRadiusPreset;
  readonly font?: string;
  /** Start from the theme instead of the settings that the app already has. */
  readonly reset?: boolean;
  readonly dryRun?: boolean;
}

/** Validated outcome of `applyBrandTheme`. */
export interface ApplyBrandThemeResult {
  readonly target: string;
  readonly runtimeFile?: string;
  readonly brandChanged: boolean;
  readonly icons: string;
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

/** Validate a CLI font argument (`--body`, `--heading`, `--label-font`, `--number-font`) against Fresh UI's catalog. */
export function parseBrandFontPreset(
  value: string,
  option: '--body' | '--heading' | '--label-font' | '--number-font',
): string {
  const found = findCatalogFont(value);
  const ids = option === '--body' ? TEXT_FONT_IDS : THEME_FONT_IDS;
  if (found && ids.includes(found.id)) return found.id;
  throw new Error(`Invalid ${option} "${value}": expected one of ${ids.join(', ')}.`);
}

/** The app's own theme settings, and its stylesheet without the block that they wrote. */
export interface AppThemeState {
  /** Absent when the app records none, also for the block of an earlier `ui:theme`. */
  readonly settings?: UiThemeSettings;
  /** Absent when the stylesheet has no complete brand block. */
  readonly themeCss?: string;
  /** The stylesheet has a brand block but the app has no matching CSS settings. */
  readonly unrecorded?: boolean;
}

/** Chart choices do not describe the brand block in tokens.css. */
export function hasBrandSettings(settings: UiThemeSettings = {}): boolean {
  return Object.keys(settings).some((name) => !name.startsWith('chart-'));
}

/** Read the app's own theme settings. Only CSS settings require a brand block. */
export async function readAppThemeState(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<AppThemeState> {
  const project = await createPathContainment(root, { fs });
  const { path } = await project.resolve(`${config.aliases.assets}/tokens.css`);
  const css = await fs.exists(path) ? await fs.readFile(path) : '';
  const charts = chartChoices(config.settings);
  const runtime = Object.keys(charts).length ? { settings: charts } : {};
  if (!css.includes('netscript:brand-theme')) return runtime;
  const { stripBrandThemeBlock } = await import('@netscript/fresh-ui/tokens');
  try {
    const themeCss = stripBrandThemeBlock(css);
    // The name alone, for example in a comment, is not a block.
    if (themeCss === css) return runtime;
    return hasBrandSettings(config.settings)
      ? { themeCss, settings: config.settings }
      : { themeCss, ...runtime, unrecorded: true };
  } catch {
    // The token build reports incomplete markers, and --force replaces them.
    return runtime;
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
  preserveCss = false,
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
  if (preserveCss) {
    const options = preset ? { preset } : undefined;
    const contrast = tokenEngine?.checkCssContrast
      ? await tokenEngine.checkCssContrast(existingCss, options)
      : (await import('@netscript/fresh-ui/tokens')).checkTokensCssContrast(existingCss, options);
    return {
      target,
      changed: false,
      warnings: [],
      settings: wanted,
      brand: {
        css: existingCss,
        changedTokens: [],
        adjustments: [],
        contrast,
      },
    };
  }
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
    radius: wanted.radius,
    font: wanted.font,
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const presetTarget = `${config.aliases.assets}/${TOKEN_PRESET_FILE}`;
  const { path: presetPath } = await project.resolve(presetTarget);
  if (brand.fontImports && !await fs.exists(presetPath)) {
    throw new Error(
      `Missing ${presetTarget}, which holds the addresses of the fonts. Run \`netscript tokens build\` first.`,
    );
  }
  const warnings: string[] = [];
  if (brand.fontImports) {
    const source = async (file: string) => {
      const { path } = await project.resolve(file);
      return await fs.exists(path)
        ? (await fs.readFile(path)).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
        : '';
    };
    const loader = `${config.aliases.lib}/theme.ts`;
    const code = await source(loader);
    if (!/\.fontImports\b/.test(code)) {
      warnings.push(
        /\bfontImports:\s*themeFontImports\(configured\.id\)/.test(code)
          ? `${loader} does not load the chosen fonts. In appTheme(), replace the property fontImports with: fontImports: (configured as { fontImports?: string[] }).fontImports ?? themeFontImports(configured.id),`
          : `The app does not load the chosen fonts yet. Add a stylesheet link for each address in fontImports of ${presetTarget}.`,
      );
    }
    const design = 'routes/(design)/design/(_shared)/theme.ts';
    if (/\bfontImports:\s*themeFontImports\(id\)/.test(await source(design))) {
      warnings.push(
        `The design preview still uses the preset fonts. In ${design}, use id === configured.id ? configured.fontImports : themeFontImports(id) for fontImports.`,
      );
    }
  }
  const cssChanged = brand.css !== existingCss;
  if (cssChanged) await fs.writeFile(path, brand.css);

  let presetChanged = false;
  if (await fs.exists(presetPath)) {
    const { fontImports: earlier, ...recorded } = JSON.parse(await fs.readFile(presetPath));
    const { fontImports } = brand;
    presetChanged = JSON.stringify(earlier) !== JSON.stringify(fontImports);
    if (presetChanged) {
      const next = { ...recorded, ...(fontImports ? { fontImports } : {}) };
      await fs.writeFile(presetPath, `${JSON.stringify(next, null, 2)}\n`);
    }
  }
  return {
    target,
    changed: cssChanged || presetChanged,
    warnings,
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
      ...(brand.radius ? { radius: brand.radius } : {}),
      ...(brand.font ? { font: brand.font } : {}),
      ...chartChoices(wanted),
    },
    brand,
  };
}

/**
 * Apply the settings of `ui:theme` to an application's `assets/tokens.css`, together with the ones
 * of earlier runs. Every other token stays. Roles that would miss their WCAG AA contrast take the
 * closest passing shade before any write. `assets/theme-preset.json` gets the addresses of the
 * chosen fonts. `components.json` records the settings used to generate `lib/theme/settings.ts`.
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
    input.radius === undefined && input.font === undefined && input.icons === undefined &&
    !input.chart?.length && !input.reset
  ) {
    throw new Error(
      'Choose a setting or pass --reset. netscript ui:theme --help lists the settings.',
    );
  }
  if (input.font !== undefined && input.body !== undefined) {
    throw new Error(
      'Choose either --body for a font of the catalog or --font for another font, not both.',
    );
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
  if (input.radius !== undefined) {
    parseBrandRadiusPreset(input.radius);
  }

  const { fs } = dependencies;
  await assertTokenApp(input.root, fs);
  const config = await readUiConfig(input.root, fs);
  if (input.icons !== undefined) config.iconLibrary = iconLibrary(input.icons);
  else if (input.reset) config.iconLibrary = UI_DEFAULT_ICON_LIBRARY;
  const state = input.reset ? {} : await readAppThemeState(input.root, config, fs);
  const { font: earlierFont, body: earlierBody, ...others } = state.settings ?? {};
  // --font and --body set the same font, so the new one takes the place of the other.
  const earlier: UiThemeSettings = {
    ...others,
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
    radius: input.radius,
    font: input.font,
    ...parseChartOptions(input.chart ?? []),
  }).filter(([, value]) => value !== undefined);

  const plan = planUiWrites(input.root, fs);
  const preserveCss = !input.reset && given.every(([key]) => key.startsWith('chart-'));
  const result = await writeBrandTheme(
    input.root,
    config,
    { ...earlier, ...Object.fromEntries(given) },
    { ...dependencies, fs: plan.fs },
    preserveCss,
  );
  const runtimeFile = await stageRuntimeSettings(input.root, {
    ...config,
    settings: result.settings,
  }, plan.fs);
  const dryRun = Boolean(input.dryRun);
  if (!dryRun) {
    await writeUiConfig(input.root, { ...config, settings: result.settings }, plan.fs);
    await plan.commit(dependencies.paths);
  }
  const kept = Object.keys(earlier).filter((name) => !given.some(([key]) => key === name));
  const replacedUnrecorded = !preserveCss && Boolean(state.unrecorded);
  return {
    ...result,
    brandChanged: result.changed,
    icons: config.iconLibrary,
    ...(runtimeFile ? { runtimeFile, changed: true } : {}),
    dryRun,
    kept,
    replacedUnrecorded,
  };
}
