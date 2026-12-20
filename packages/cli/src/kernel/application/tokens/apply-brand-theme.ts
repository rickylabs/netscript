import { THEME_INITIAL_SCHEMES, THEME_SETTINGS } from '@netscript/fresh-ui/token-config';
import type { BrandThemeInput, BrandThemeResult } from '@netscript/fresh-ui/tokens';
import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import type { UiConfig, UiThemeSettings } from '../../domain/ui/ui-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { createPathContainment, type PathContainment } from '../paths/path-containment.ts';
import { readUiConfig, writeUiConfig } from '../ui/v2/config-lock.ts';
import { planUiWrites } from '../ui/v2/ui-write-plan.ts';
import { assertTokenApp, resolveRecordedAppPreset } from './token-files.ts';

/** Collaborators for applying brand theme knobs to a Fresh application. */
export interface ApplyBrandThemeDependencies {
  readonly fs: FileSystemPort;
  readonly tokenEngine?: TokenEnginePort;
  readonly paths?: UiRegistryPathPort;
}

/** Settings for `netscript ui:theme`, with the names of a theme code. */
export interface ApplyBrandThemeInput extends UiThemeSettings {
  readonly root: string;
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
  /** What is still to do in the app, and an error color that looks like the brand color. */
  readonly warnings: readonly string[];
  readonly brand: BrandThemeResult;
}

/** The name of a setting as a property, such as `primaryDark` for `primary-dark`. */
export function settingProperty(name: string): string {
  return name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
}

/** The start mode has no token, so the stylesheet generator does not check it. */
function startMode(scheme: string | undefined): 'light' | 'dark' | undefined {
  if (scheme === undefined || scheme === 'device') return;
  if (scheme === 'light' || scheme === 'dark') return scheme;
  throw new Error(
    `Invalid --scheme "${scheme}": expected one of ${THEME_INITIAL_SCHEMES.join(', ')}.`,
  );
}

/** The app's own theme settings, and its stylesheet without the block that they wrote. */
export interface AppThemeState {
  /** Absent when the app records none, also for the block of an earlier `ui:theme`. */
  readonly settings?: UiThemeSettings;
  /** Absent when the stylesheet has no complete brand block. */
  readonly themeCss?: string;
}

/** The start mode of the app. `theme-preset.json` holds it, and the record replaces a missing file. */
async function readAppScheme(
  presetPath: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<'light' | 'dark' | undefined> {
  let scheme: unknown = config.settings?.scheme;
  if (await fs.exists(presetPath)) {
    try {
      scheme = JSON.parse(await fs.readFile(presetPath)).scheme;
    } catch {
      // The token build replaces a file that cannot be read.
    }
  }
  return scheme === 'light' || scheme === 'dark' ? scheme : undefined;
}

/** Write the metadata that the app reads, and only when it changes. Other fields stay. */
async function syncAppPreset(
  path: string,
  wanted: { readonly fontImports?: readonly string[]; readonly scheme?: 'light' | 'dark' },
  fs: FileSystemPort,
): Promise<boolean> {
  if (!await fs.exists(path)) return false;
  const earlier = JSON.parse(await fs.readFile(path));
  const { fontImports: _fonts, scheme: _scheme, ...others } = earlier;
  const next = {
    ...others,
    ...(wanted.scheme ? { scheme: wanted.scheme } : {}),
    ...(wanted.fontImports ? { fontImports: wanted.fontImports } : {}),
  };
  const same = JSON.stringify([earlier.scheme, earlier.fontImports]) ===
    JSON.stringify([next.scheme, next.fontImports]);
  if (!same) await fs.writeFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return !same;
}

/** What to write into an app from before the start mode, whose files a command never changes. */
async function schemeWarning(
  project: PathContainment,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const { path } = await project.resolve('routes/_app.tsx');
  if (!await fs.exists(path) || (await fs.readFile(path)).includes('data-default-scheme')) return;
  return `routes/_app.tsx does not read the start mode yet. Add \`data-default-scheme\` to <html> with \`scheme\` from ${config.aliases.assets}/${TOKEN_PRESET_FILE}, and let THEME_INIT_SCRIPT read that attribute before matchMedia.`;
}

/** Advice when buttons and errors have nearly the same color, also for a red-green color blindness. */
async function errorColorWarning(brand: BrandThemeResult): Promise<string | undefined> {
  const { errorColorIsClose, suggestedErrorPalette } = await import('@netscript/fresh-ui/tokens');
  const close = [[brand.lightPrimary, brand.lightError], [brand.darkPrimary, brand.darkError]]
    .find(([primary, error]) => primary && error && errorColorIsClose(primary, error));
  if (!close) return;
  return `The brand color is close to the error color. Another error color: netscript ui:theme --errors ${
    suggestedErrorPalette(close[0]!, close[1]!)
  }`;
}

/** Read the app's own theme settings. Those of the stylesheet count only while their block is in it. */
export async function readAppThemeState(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<AppThemeState> {
  const project = await createPathContainment(root, { fs });
  const { path } = await project.resolve(`${config.aliases.assets}/tokens.css`);
  const css = await fs.exists(path) ? await fs.readFile(path) : '';
  const { path: presetPath } = await project.resolve(
    `${config.aliases.assets}/${TOKEN_PRESET_FILE}`,
  );
  const scheme = await readAppScheme(presetPath, config, fs);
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
  const { scheme: _scheme, ...cssSettings } = config.settings ?? {};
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

/** The settings with the values that the stylesheet has now, in the order of a theme code. */
function resolvedSettings(
  wanted: UiThemeSettings,
  scheme: 'light' | 'dark' | undefined,
  brand: BrandThemeResult,
): UiThemeSettings {
  const values: Readonly<Record<string, unknown>> = {
    ...brand,
    primary: brand.lightPrimary,
    primaryDark: brand.darkPrimary,
    scheme,
  };
  const initial = new Map<string, string | undefined>(
    THEME_SETTINGS.map((rule) => [rule.name, rule.initial]),
  );
  return Object.fromEntries(
    [...initial.keys(), 'radius', 'font']
      .filter((name) => name in wanted)
      .map((name) => [name, values[settingProperty(name)]])
      .filter(([name, value]) => value !== undefined && value !== initial.get(String(name))),
  );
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
  const { scheme: wantedScheme, ...tokens } = wanted;
  const scheme = startMode(wantedScheme);
  const brandInput: BrandThemeInput = {
    ...Object.fromEntries(
      Object.entries(tokens).map(([name, value]) => [settingProperty(name), value]),
    ),
    existingCss,
    ...(preset ? { preset } : {}),
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const presetTarget = `${config.aliases.assets}/${TOKEN_PRESET_FILE}`;
  const { path: presetPath } = await project.resolve(presetTarget);
  if ((brand.fontImports || scheme) && !await fs.exists(presetPath)) {
    throw new Error(
      `Missing ${presetTarget}, which holds the fonts and the start mode of the app. Run \`netscript tokens build\` first.`,
    );
  }
  const cssChanged = brand.css !== existingCss;
  if (cssChanged) await fs.writeFile(path, brand.css);

  const presetChanged = await syncAppPreset(
    presetPath,
    { fontImports: brand.fontImports, scheme },
    fs,
  );
  const loader = `${config.aliases.lib}/theme.ts`;
  const { path: loaderPath } = await project.resolve(loader);
  const loaderCode = await fs.exists(loaderPath)
    ? (await fs.readFile(loaderPath)).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
    : '';
  // The loader of a new app and an own loader read the addresses. The one of an older app does not.
  const loadsFonts = !brand.fontImports || /\.fontImports\b/.test(loaderCode);
  const warnings = [
    !loadsFonts &&
    (/\bfontImports:\s*themeFontImports\(configured\.id\)/.test(loaderCode)
      ? `${loader} does not load the chosen fonts. In appTheme(), replace the property fontImports with: fontImports: (configured as { fontImports?: string[] }).fontImports ?? themeFontImports(configured.id),`
      : `The app does not load the chosen fonts yet. Add a stylesheet link for each address in fontImports of ${presetTarget}.`),
    scheme && await schemeWarning(project, config, fs),
    (wanted.primary || wanted['primary-dark']) && await errorColorWarning(brand),
  ].filter((warning) => typeof warning === 'string');

  return {
    target,
    changed: cssChanged || presetChanged,
    warnings,
    settings: resolvedSettings(wanted, scheme, brand),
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
  const { root, reset, dryRun = false, ...options } = input;
  const given: UiThemeSettings = Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  );
  if (Object.keys(given).length === 0 && !reset) {
    throw new Error(
      'Choose a setting or pass --reset. netscript ui:theme --help lists the settings.',
    );
  }
  if (given.font && given.body) {
    throw new Error(
      'Choose either --body for a font of the catalog or --font for another font, not both.',
    );
  }

  const { fs } = dependencies;
  await assertTokenApp(root, fs);
  const config = await readUiConfig(root, fs);
  const state = reset ? {} : await readAppThemeState(root, config, fs);
  const { font: earlierFont, body: earlierBody, ...others } = state.settings ?? {};
  // --font and --body set the same font, so the new one takes the place of the other.
  const earlier: UiThemeSettings = {
    ...others,
    ...(earlierFont && !given.body ? { font: earlierFont } : {}),
    ...(earlierBody && !given.font ? { body: earlierBody } : {}),
  };

  const plan = planUiWrites(root, fs);
  const result = await writeBrandTheme(root, config, { ...earlier, ...given }, {
    ...dependencies,
    fs: plan.fs,
  });
  if (!dryRun) {
    await writeUiConfig(root, { ...config, settings: result.settings }, plan.fs);
    await plan.commit(dependencies.paths);
  }
  const kept = Object.keys(earlier).filter((name) => !(name in given));
  const { scheme: _scheme, ...recorded } = config.settings ?? {};
  const replacedUnrecorded = state.themeCss !== undefined && Object.keys(recorded).length === 0;
  return { ...result, dryRun, kept, replacedUnrecorded };
}
