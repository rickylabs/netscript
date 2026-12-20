import {
  BRAND_RADIUS_PRESETS,
  type BrandRadiusPreset,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeGroundPreset,
  type ThemeTintLevel,
} from '@netscript/fresh-ui/token-config';
import type { BrandThemeResult } from '@netscript/fresh-ui/tokens';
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
  readonly brand: BrandThemeResult;
}

const GRAY_HUE_PATTERN = /^hue-(?:0|[1-9]\d?|[12]\d\d|3[0-5]\d)$/;

/** Validate a CLI `--gray` argument against Fresh UI's gray families and `hue-0`..`hue-359`. */
export function parseBrandGrayPreset(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (
    (THEME_GRAY_NAMES as readonly string[]).includes(normalized) ||
    GRAY_HUE_PATTERN.test(normalized)
  ) {
    return normalized;
  }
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
): Promise<Pick<ApplyBrandThemeResult, 'target' | 'changed' | 'settings' | 'brand'>> {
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
    radius: wanted.radius,
    font: wanted.font,
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const changed = brand.css !== existingCss;
  if (changed) await fs.writeFile(path, brand.css);
  return {
    target,
    changed,
    settings: {
      ...(wanted.primary ? { primary: brand.lightPrimary } : {}),
      ...(wanted['primary-dark'] ? { 'primary-dark': brand.darkPrimary } : {}),
      ...(brand.gray ? { gray: brand.gray } : {}),
      ...(brand.tint && brand.tint !== 'medium' ? { tint: brand.tint } : {}),
      ...(brand.ground ? { ground: brand.ground } : {}),
      ...(brand.radius ? { radius: brand.radius } : {}),
      ...(brand.font ? { font: brand.font } : {}),
    },
    brand,
  };
}

/**
 * Apply brand and surface settings (`--primary`, `--primary-dark`, `--gray`, `--tint`, `--ground`,
 * `--radius`, `--font`) to an application's `assets/tokens.css`, together with the settings of
 * earlier runs. Every other token stays. Roles that would miss their WCAG AA contrast take the
 * closest passing shade before any write. `components.json` records the settings. Never adds a
 * theme item or changes other files.
 */
export async function applyBrandTheme(
  input: ApplyBrandThemeInput,
  dependencies: ApplyBrandThemeDependencies,
): Promise<ApplyBrandThemeResult> {
  if (
    input.primary === undefined && input.primaryDark === undefined &&
    input.gray === undefined && input.tint === undefined && input.ground === undefined &&
    input.radius === undefined && input.font === undefined && !input.reset
  ) {
    throw new Error(
      'Specify at least one setting: --primary <color>, --primary-dark <color>, --gray <family|hue-N>, --tint low|medium|high, --ground white|soft|tinted|paper|deep, --radius sharp|default|soft, or --font <family>. --reset goes back to the theme.',
    );
  }
  const gray = input.gray !== undefined ? parseBrandGrayPreset(input.gray) : undefined;
  const tint = input.tint !== undefined ? parseBrandTintPreset(input.tint) : undefined;
  const ground = input.ground !== undefined ? parseBrandGroundPreset(input.ground) : undefined;
  if (input.radius !== undefined) {
    parseBrandRadiusPreset(input.radius);
  }

  const { fs } = dependencies;
  await assertTokenApp(input.root, fs);
  const config = await readUiConfig(input.root, fs);
  const state = input.reset ? {} : await readAppThemeState(input.root, config, fs);
  const earlier = state.settings ?? {};
  const given = Object.entries({
    primary: input.primary,
    'primary-dark': input.primaryDark,
    gray,
    tint,
    ground,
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
