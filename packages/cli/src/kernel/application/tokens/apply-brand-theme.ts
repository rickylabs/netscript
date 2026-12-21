import {
  BRAND_RADIUS_PRESETS,
  COMPONENT_FORMS,
  type ComponentForms,
  componentForms,
  radiusToCorners,
  THEME_INITIAL_SCHEMES,
  THEME_SETTINGS,
  TOKEN_PRESETS,
} from '@netscript/fresh-ui/token-config';
import type { BrandThemeInput, BrandThemeResult } from '@netscript/fresh-ui/tokens';
import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import {
  UI_DEFAULT_ICON_LIBRARY,
  type UiConfig,
  type UiThemeSettings,
} from '../../domain/ui/ui-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { createPathContainment, type PathContainment } from '../paths/path-containment.ts';
import { readUiConfig, writeUiConfig } from '../ui/v2/config-lock.ts';
import { planUiWrites } from '../ui/v2/ui-write-plan.ts';
import { readAppPreferences } from './build-app-tokens.ts';
import { syncFormStyles } from './form-styles.ts';
import {
  chartChoices,
  iconLibrary,
  parseChartOptions,
  stageRuntimeSettings,
} from './runtime-settings.ts';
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
  readonly icons?: string;
  readonly chart?: readonly string[];
  /** Start from the theme instead of the settings that the app already has. */
  readonly reset?: boolean;
  readonly dryRun?: boolean;
}

/** Validated outcome of `applyBrandTheme`. */
export interface ApplyBrandThemeResult {
  readonly target: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  /** Metadata can change even when the stylesheet stays the same. */
  readonly cssChanged: boolean;
  readonly formsChanged: boolean;
  readonly presetChanges: readonly ('density' | 'scheme' | 'fontImports' | 'forms')[];
  readonly runtimeFile?: string;
  readonly icons: string;
  readonly presetTarget: string;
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

type SettingProperty<Name extends string> = Name extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<SettingProperty<Tail>>}`
  : Name;

/** Both the option parser and the theme generator use `primaryDark` for `primary-dark`. */
export function settingProperty<Name extends string>(name: Name): SettingProperty<Name> {
  return name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()) as SettingProperty<
    Name
  >;
}

/** `--radius` is the earlier name of `--corners`, with three of its values. */
function withCorners({ radius, ...settings }: UiThemeSettings): UiThemeSettings {
  if (radius === undefined) return settings;
  if (!BRAND_RADIUS_PRESETS.includes(radius)) {
    throw new Error(
      `Invalid --radius "${radius}": expected one of ${BRAND_RADIUS_PRESETS.join(', ')}.`,
    );
  }
  return { corners: radiusToCorners(radius), ...settings };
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
  /** The stylesheet contains an older brand block without matching settings in components.json. */
  readonly unrecordedCss?: boolean;
}

/** Write the metadata that the app reads, and only when it changes. Other fields stay. */
async function syncAppPreset(
  path: string,
  wanted: {
    readonly fontImports?: readonly string[];
    readonly scheme?: 'light' | 'dark';
    readonly density?: string;
    readonly preserveCss?: boolean;
    readonly forms: ComponentForms;
  },
  fs: FileSystemPort,
): Promise<ApplyBrandThemeResult['presetChanges']> {
  if (!await fs.exists(path)) return [];
  const earlier = JSON.parse(await fs.readFile(path));
  const { fontImports: _fonts, scheme: _scheme, forms: _forms, ...others } = earlier;
  const density = wanted.preserveCss
    ? earlier.density
    : wanted.density ?? TOKEN_PRESETS.find(({ id }) => id === earlier.id)?.density;
  const fontImports = wanted.preserveCss ? earlier.fontImports : wanted.fontImports;
  const next = {
    ...others,
    // Without a setting, the density of the theme comes back.
    ...(density && (wanted.density || 'density' in earlier) ? { density } : {}),
    ...(Object.keys(wanted.forms).length ? { forms: wanted.forms } : {}),
    ...(wanted.scheme ? { scheme: wanted.scheme } : {}),
    ...(fontImports ? { fontImports } : {}),
  };
  const changes = (['density', 'scheme', 'fontImports', 'forms'] as const).filter((field) =>
    JSON.stringify(earlier[field]) !== JSON.stringify(next[field])
  );
  if (changes.length) await fs.writeFile(path, `${JSON.stringify(next, null, 2)}\n`);
  return changes;
}

/** What to write into an app from before the start mode, whose files a command never changes. */
async function schemeWarning(
  project: PathContainment,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const { path } = await project.resolve('routes/_app.tsx');
  if (!await fs.exists(path)) return;
  const shell = (await fs.readFile(path)).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
  if (
    /data-default-scheme\s*=/.test(shell) &&
    /getAttribute\(['"]data-default-scheme['"]\)/.test(shell)
  ) return;
  return `routes/_app.tsx does not read the start mode yet. Expose the optional scheme from ${config.aliases.assets}/${TOKEN_PRESET_FILE} on the preset in ${config.aliases.lib}/theme.ts. Set data-default-scheme on <html> from the preset. Read it after the saved preference and before the device setting.`;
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
  // The record replaces a missing file. Whoever edits the file decides.
  const { scheme, forms } = await fs.exists(presetPath)
    ? await readAppPreferences(presetPath, fs)
    : { scheme: startMode(config.settings?.scheme), forms: componentForms(config.settings ?? {}) };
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
  const tokens = tokenSettings(withCorners(config.settings ?? {}));
  const hasCssSettings = themeCss !== undefined && Object.keys(tokens).length > 0;
  const settings: UiThemeSettings = {
    ...(hasCssSettings ? tokens : {}),
    ...chartChoices(config.settings),
    ...forms,
    ...(scheme ? { scheme } : {}),
  };
  return {
    ...(themeCss !== undefined ? { themeCss, unrecordedCss: !hasCssSettings } : {}),
    ...(Object.keys(settings).length > 0 ? { settings } : {}),
  };
}

/** The start mode, charts and component forms live outside the brand token block. */
function tokenSettings(settings: UiThemeSettings): UiThemeSettings {
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) =>
      key !== 'scheme' && !key.startsWith('chart-') && !Object.hasOwn(COMPONENT_FORMS, key)
    ),
  );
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
    [...initial.keys(), 'font']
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
  preserveCss = false,
): Promise<
  Pick<
    ApplyBrandThemeResult,
    | 'target'
    | 'changed'
    | 'cssChanged'
    | 'presetChanges'
    | 'presetTarget'
    | 'settings'
    | 'warnings'
    | 'brand'
  >
> {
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
  const tokens = tokenSettings(wanted);
  const forms = componentForms(wanted);
  const hasForms = Object.keys(forms).length > 0;
  const scheme = startMode(wanted.scheme);
  const brandInput: BrandThemeInput = {
    ...Object.fromEntries(
      Object.entries(tokens).map(([name, value]) => [settingProperty(name), value]),
    ),
    existingCss,
    ...(preset ? { preset } : {}),
  };
  const brand: BrandThemeResult = preserveCss
    ? {
      css: existingCss,
      changedTokens: [],
      adjustments: [],
      contrast: tokenEngine?.checkCssContrast
        ? await tokenEngine.checkCssContrast(existingCss, { preset })
        : (await import('@netscript/fresh-ui/tokens')).checkTokensCssContrast(existingCss, {
          preset,
        }),
    }
    : tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);
  const presetTarget = `${config.aliases.assets}/${TOKEN_PRESET_FILE}`;
  const { path: presetPath } = await project.resolve(presetTarget);
  if ((brand.fontImports || brand.density || scheme || hasForms) && !await fs.exists(presetPath)) {
    throw new Error(
      `Missing ${presetTarget}, which holds the fonts, density, component forms and start mode of the app. Run \`netscript tokens build\` first.`,
    );
  }
  const appWarnings: string[] = [];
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
      appWarnings.push(
        /\bfontImports:\s*themeFontImports\(configured\.id\)/.test(code)
          ? `${loader} does not load the chosen fonts. In appTheme(), replace the property fontImports with: fontImports: (configured as { fontImports?: string[] }).fontImports ?? themeFontImports(configured.id),`
          : `The app does not load the chosen fonts yet. Add a stylesheet link for each address in fontImports of ${presetTarget}.`,
      );
    }
    const design = 'routes/(design)/design/(_shared)/theme.ts';
    if (/\bfontImports:\s*themeFontImports\(id\)/.test(await source(design))) {
      appWarnings.push(
        `The design preview still uses the preset fonts. In ${design}, use id === configured.id ? configured.fontImports : themeFontImports(id) for fontImports.`,
      );
    }
  }
  if (hasForms) {
    const shell = (await project.resolve('routes/_app.tsx')).path;
    if (!await fs.exists(shell) || !(await fs.readFile(shell)).includes('data-form-')) {
      appWarnings.push(
        `Expose forms from ${presetTarget} on preset in ${config.aliases.lib}/theme.ts. In routes/_app.tsx set data-form-<name> on <html> for each entry in preset.forms.`,
      );
    }
  }
  const cssChanged = brand.css !== existingCss;
  if (cssChanged) await fs.writeFile(path, brand.css);

  const presetChanges = await syncAppPreset(
    presetPath,
    {
      fontImports: brand.fontImports,
      scheme,
      density: brand.density,
      forms,
      preserveCss,
    },
    fs,
  );
  const warnings = [
    ...appWarnings,
    scheme && await schemeWarning(project, config, fs),
    brand.similarErrors &&
    `The brand and error colors may look alike in ${brand.similarErrors.join(' and ')} mode.` +
      (brand.suggestedErrors ? ` Try netscript ui:theme --errors ${brand.suggestedErrors}` : ''),
  ].filter((warning) => typeof warning === 'string');

  return {
    target,
    changed: cssChanged || presetChanges.length > 0,
    cssChanged,
    presetChanges,
    presetTarget,
    warnings,
    settings: {
      ...(preserveCss
        ? { ...tokens, ...(scheme ? { scheme } : {}) }
        : resolvedSettings(wanted, scheme, brand)),
      ...chartChoices(wanted),
      ...forms,
    },
    brand,
  };
}

/**
 * Apply the settings of `ui:theme` to an application's `assets/tokens.css`, together with the ones
 * of earlier runs. Every other token stays. Roles that would miss their WCAG AA contrast take the
 * closest passing shade before any write. `assets/theme-preset.json` gets the addresses of the
 * chosen fonts, density, start mode and component forms. The selected form sheets go into
 * `assets/styles.css`. `components.json` records the settings and
 * `lib/theme/settings.ts` supplies the app's icon set and charts.
 */
export async function applyBrandTheme(
  input: ApplyBrandThemeInput,
  dependencies: ApplyBrandThemeDependencies,
): Promise<ApplyBrandThemeResult> {
  const { root, reset, dryRun = false, icons, chart, ...options } = input;
  if (options.corners !== undefined && options.radius !== undefined) {
    throw new Error('Choose either --corners or --radius, not both.');
  }
  const given = withCorners(Object.fromEntries(
    Object.entries({ ...options, ...parseChartOptions(chart ?? []) }).filter(([, value]) =>
      value !== undefined
    ),
  ));
  if (Object.keys(given).length === 0 && icons === undefined && !reset) {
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
  if (icons !== undefined) config.iconLibrary = iconLibrary(icons);
  else if (reset) config.iconLibrary = UI_DEFAULT_ICON_LIBRARY;
  const state = reset ? {} : await readAppThemeState(root, config, fs);
  const { font: earlierFont, body: earlierBody, ...others } = state.settings ?? {};
  // --font and --body set the same font, so the new one takes the place of the other.
  const earlier: UiThemeSettings = {
    ...others,
    ...(earlierFont && !given.body ? { font: earlierFont } : {}),
    ...(earlierBody && !given.font ? { body: earlierBody } : {}),
  };

  const plan = planUiWrites(root, fs);
  const preserveCss = !reset && Object.keys(tokenSettings(given)).length === 0;
  const result = await writeBrandTheme(root, config, { ...earlier, ...given }, {
    ...dependencies,
    fs: plan.fs,
  }, preserveCss);
  const project = await createPathContainment(root, { fs: plan.fs });
  const formsChanged = await syncFormStyles(
    project,
    plan.fs,
    config.aliases.assets,
    componentForms(result.settings),
  );
  const updated = { ...config, settings: result.settings };
  const runtimeFile = await stageRuntimeSettings(root, updated, plan.fs);
  if (!dryRun) {
    await writeUiConfig(root, updated, plan.fs);
    await plan.commit(dependencies.paths);
  }
  const kept = Object.keys(earlier).filter((name) => !(name in given));
  const replacedUnrecorded = !!state.unrecordedCss && result.cssChanged;
  const warnings = [...result.warnings];
  if (preserveCss && state.unrecordedCss) {
    warnings.push(
      `${result.target} has settings that are not recorded in components.json. This change keeps them. A theme code cannot include them until you record them with ui:theme.`,
    );
  }
  return {
    ...result,
    changed: result.changed || formsChanged || !!runtimeFile,
    formsChanged,
    ...(runtimeFile ? { runtimeFile } : {}),
    icons: config.iconLibrary,
    warnings,
    dryRun,
    kept,
    replacedUnrecorded,
  };
}
