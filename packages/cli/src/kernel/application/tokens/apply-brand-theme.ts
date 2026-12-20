import {
  BRAND_RADIUS_PRESETS,
  type BrandRadiusPreset,
  isThemeGray,
  THEME_AREA_SURFACES,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_TINT_LEVELS,
  type ThemeAreaSurface,
  type ThemeErrorPalette,
  type ThemeGroundPreset,
  type ThemeInitialScheme,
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
  readonly sidebar?: ThemeAreaSurface;
  readonly topbar?: ThemeAreaSurface;
  readonly scheme?: ThemeInitialScheme;
  readonly errors?: ThemeErrorPalette;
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
  /** Hint when the brand color is close to the error color, with the command to change it. */
  readonly errorColorHint?: string;
  /** Note when `scheme` was written to `theme-preset.json` but the app shell does not read it yet. */
  readonly schemeNote?: string;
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

/** Validate a CLI `--sidebar` or `--topbar` argument against Fresh UI's area surface options. */
export function parseBrandAreaSurface(
  value: string,
  option: '--sidebar' | '--topbar',
): ThemeAreaSurface {
  const normalized = value.trim().toLowerCase();
  if ((THEME_AREA_SURFACES as readonly string[]).includes(normalized)) {
    return normalized as ThemeAreaSurface;
  }
  throw new Error(
    `Invalid ${option} "${value}": expected one of ${THEME_AREA_SURFACES.join(', ')}.`,
  );
}

/** Validate a CLI `--scheme` argument against Fresh UI's initial scheme options. */
export function parseBrandInitialScheme(value: string): ThemeInitialScheme {
  const normalized = value.trim().toLowerCase();
  if ((THEME_INITIAL_SCHEMES as readonly string[]).includes(normalized)) {
    return normalized as ThemeInitialScheme;
  }
  throw new Error(
    `Invalid --scheme "${value}": expected one of ${THEME_INITIAL_SCHEMES.join(', ')}.`,
  );
}

/** Validate a CLI `--errors` argument against Fresh UI's error color palettes. */
export function parseBrandErrorPalette(value: string): ThemeErrorPalette {
  const normalized = value.trim().toLowerCase();
  if ((THEME_ERROR_PALETTES as readonly string[]).includes(normalized)) {
    return normalized as ThemeErrorPalette;
  }
  throw new Error(
    `Invalid --errors "${value}": expected one of ${THEME_ERROR_PALETTES.join(', ')}.`,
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

async function readPresetScheme(
  project: Awaited<ReturnType<typeof createPathContainment>>,
  assetsAlias: string,
  fs: FileSystemPort,
): Promise<'light' | 'dark' | undefined> {
  const { path } = await project.resolve(`${assetsAlias}/theme-preset.json`);
  if (!await fs.exists(path)) return undefined;
  try {
    const parsed = JSON.parse(await fs.readFile(path)) as { readonly scheme?: unknown };
    if (parsed.scheme === 'light' || parsed.scheme === 'dark') return parsed.scheme;
  } catch {
    // Ignore malformed metadata here; token-files validation reports it when needed.
  }
  return undefined;
}

/** Write or remove the optional `scheme` field in `assets/theme-preset.json` only when it changes. */
async function syncPresetScheme(
  project: Awaited<ReturnType<typeof createPathContainment>>,
  assetsAlias: string,
  wantedScheme: 'light' | 'dark' | undefined,
  fs: FileSystemPort,
): Promise<boolean> {
  const { path } = await project.resolve(`${assetsAlias}/theme-preset.json`);
  if (!await fs.exists(path)) {
    if (wantedScheme !== undefined) {
      throw new Error(
        `Missing ${assetsAlias}/theme-preset.json. Run \`netscript ui:init\` or \`netscript tokens build\` first.`,
      );
    }
    return false;
  }
  const raw = await fs.readFile(path);
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const currentScheme = parsed.scheme === 'light' || parsed.scheme === 'dark'
    ? parsed.scheme
    : undefined;
  if (currentScheme === wantedScheme && (wantedScheme !== undefined || !('scheme' in parsed))) {
    return false;
  }
  const next: Record<string, unknown> = { ...parsed };
  if (wantedScheme !== undefined) {
    next.scheme = wantedScheme;
  } else {
    delete next.scheme;
  }
  const trailingNewline = raw.endsWith('\n') ? '\n' : '';
  await fs.writeFile(path, JSON.stringify(next, null, 2) + trailingNewline);
  return true;
}

async function detectMissingSchemeSupport(
  project: Awaited<ReturnType<typeof createPathContainment>>,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const appPath = (await project.resolve('routes/_app.tsx')).path;
  const themeLibPath = (await project.resolve(`${config.aliases.lib}/theme.ts`)).path;
  const hasApp = await fs.exists(appPath);
  const hasThemeLib = await fs.exists(themeLibPath);
  if (!hasApp && !hasThemeLib) return undefined;
  const appContent = hasApp ? await fs.readFile(appPath) : '';
  const themeLibContent = hasThemeLib ? await fs.readFile(themeLibPath) : '';
  const appReadsScheme = !hasApp ||
    appContent.includes('data-default-scheme') || appContent.includes('.scheme');
  const libReadsScheme = !hasThemeLib || themeLibContent.includes('scheme');
  if (appReadsScheme && libReadsScheme) return undefined;
  return `routes/_app.tsx does not read ${config.aliases.assets}/theme-preset.json "scheme" yet. Add \`data-default-scheme={preset.scheme}\` on \`<html>\` and read \`document.documentElement.getAttribute('data-default-scheme')\` before \`matchMedia\` in \`THEME_INIT_SCRIPT\`.`;
}

/** Read the app's own theme settings. CSS settings count while their block is in `tokens.css`; `scheme` counts while set in `theme-preset.json`. */
export async function readAppThemeState(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<AppThemeState> {
  const project = await createPathContainment(root, { fs });
  const { path } = await project.resolve(`${config.aliases.assets}/tokens.css`);
  const css = await fs.exists(path) ? await fs.readFile(path) : '';
  const scheme = await readPresetScheme(project, config.aliases.assets, fs);
  let themeCss: string | undefined;
  if (css.includes('netscript:brand-theme')) {
    const { stripBrandThemeBlock } = await import('@netscript/fresh-ui/tokens');
    try {
      const stripped = stripBrandThemeBlock(css);
      // The name alone, for example in a comment, is not a block.
      if (stripped !== css) themeCss = stripped;
    } catch {
      // The token build reports incomplete markers, and --force replaces them.
    }
  }
  const { scheme: _recordedScheme, ...cssSettings } = config.settings ?? {};
  const hasCssSettings = themeCss !== undefined && Object.keys(cssSettings).length > 0;
  const settings: UiThemeSettings = {
    ...(hasCssSettings ? cssSettings : {}),
    ...(scheme ? { scheme } : {}),
  };
  return {
    ...(themeCss !== undefined ? { themeCss } : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
  };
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
    sidebar: wanted.sidebar,
    topbar: wanted.topbar,
    errors: wanted.errors,
    radius: wanted.radius,
    font: wanted.font,
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const cssChanged = brand.css !== existingCss;
  if (cssChanged) await fs.writeFile(path, brand.css);
  const wantedScheme = wanted.scheme === 'light' || wanted.scheme === 'dark'
    ? wanted.scheme
    : undefined;
  const schemeChanged = await syncPresetScheme(project, config.aliases.assets, wantedScheme, fs);
  const changed = cssChanged || schemeChanged;
  return {
    target,
    changed,
    settings: {
      ...(wanted.primary ? { primary: brand.lightPrimary } : {}),
      ...(wanted['primary-dark'] ? { 'primary-dark': brand.darkPrimary } : {}),
      ...(brand.gray ? { gray: brand.gray } : {}),
      ...(brand.tint && brand.tint !== 'medium' ? { tint: brand.tint } : {}),
      ...(brand.ground ? { ground: brand.ground } : {}),
      ...(brand.sidebar ? { sidebar: brand.sidebar } : {}),
      ...(brand.topbar ? { topbar: brand.topbar } : {}),
      ...(wantedScheme ? { scheme: wantedScheme } : {}),
      ...(brand.errors ? { errors: brand.errors } : {}),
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
    input.sidebar === undefined && input.topbar === undefined &&
    input.scheme === undefined && input.errors === undefined &&
    input.radius === undefined && input.font === undefined && !input.reset
  ) {
    throw new Error(
      'Specify at least one setting: --primary <color>, --primary-dark <color>, --gray <family|hue-N>, --tint low|medium|high, --ground white|soft|tinted|paper|deep, --sidebar page|light|dark|brand, --topbar page|light|dark|brand, --scheme device|light|dark, --errors orange|crimson|magenta, --radius sharp|default|soft, or --font <family>. --reset goes back to the theme.',
    );
  }
  const gray = input.gray !== undefined ? parseBrandGrayPreset(input.gray) : undefined;
  const tint = input.tint !== undefined ? parseBrandTintPreset(input.tint) : undefined;
  const ground = input.ground !== undefined ? parseBrandGroundPreset(input.ground) : undefined;
  const sidebar = input.sidebar !== undefined
    ? parseBrandAreaSurface(input.sidebar, '--sidebar')
    : undefined;
  const topbar = input.topbar !== undefined
    ? parseBrandAreaSurface(input.topbar, '--topbar')
    : undefined;
  const scheme = input.scheme !== undefined ? parseBrandInitialScheme(input.scheme) : undefined;
  const errors = input.errors !== undefined ? parseBrandErrorPalette(input.errors) : undefined;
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
    sidebar,
    topbar,
    scheme,
    errors,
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
  const replacedUnrecorded = state.themeCss !== undefined &&
    Object.keys(config.settings ?? {}).filter((key) => key !== 'scheme').length === 0;

  let errorColorHint: string | undefined;
  if (
    result.settings.primary !== undefined || result.settings['primary-dark'] !== undefined ||
    result.settings.errors !== undefined
  ) {
    const { errorColorIsClose, suggestedErrorPalette } = await import('@netscript/fresh-ui/tokens');
    const lightClose = Boolean(
      result.brand.lightPrimary && result.brand.lightError &&
        errorColorIsClose(result.brand.lightPrimary, result.brand.lightError),
    );
    const darkClose = Boolean(
      result.brand.darkPrimary && result.brand.darkError &&
        errorColorIsClose(result.brand.darkPrimary, result.brand.darkError),
    );
    if (lightClose || darkClose) {
      const checkPrimary = lightClose ? result.brand.lightPrimary! : result.brand.darkPrimary!;
      const checkError = lightClose ? result.brand.lightError! : result.brand.darkError!;
      const suggested = suggestedErrorPalette(checkPrimary, checkError);
      errorColorHint =
        `The brand color is close to the error color. Set another error color with \`netscript ui:theme --errors ${suggested}\`.`;
    }
  }

  let schemeNote: string | undefined;
  if (result.settings.scheme === 'light' || result.settings.scheme === 'dark') {
    const project = await createPathContainment(input.root, { fs });
    schemeNote = await detectMissingSchemeSupport(project, config, fs);
  }

  return {
    ...result,
    dryRun,
    kept,
    replacedUnrecorded,
    ...(errorColorHint ? { errorColorHint } : {}),
    ...(schemeNote ? { schemeNote } : {}),
  };
}
