import { basename, relative, resolve } from '@std/path';
import { readAppThemeState, writeBrandTheme } from '../../../tokens/apply-brand-theme.ts';
import { buildAppTokens } from '../../../tokens/build-app-tokens.ts';
import { createTokenContainment, readTokenConfig } from '../../../tokens/token-files.ts';
import {
  TOKEN_ASSET_DIR,
  TOKEN_CONFIG_FILE,
  TOKEN_OVERRIDE_FILE,
} from '../../../../domain/tokens/token-config.ts';
import type { UiConfig, UiThemeSettings } from '../../../../domain/ui/ui-config.ts';
import type { UiRegistryDependencies } from '../registry-client.ts';
import type { UiWritePlan } from '../ui-write-plan.ts';

/** Reuse S1 validation/compilation once, selecting only the requested generated output files. */
export async function stageUiPresetTokens(input: {
  readonly root: string;
  readonly preset: string;
  readonly only: ReadonlySet<string>;
  readonly config: UiConfig;
  readonly plan: UiWritePlan;
  readonly deps: UiRegistryDependencies;
  readonly force?: boolean;
  /** The settings of a theme code. They replace the settings of the app. */
  readonly settings?: UiThemeSettings;
}): Promise<{
  readonly preset: string;
  /** Every setting that the app has now. */
  readonly settings?: UiThemeSettings;
  /** The earlier settings of the app that a theme code dropped. */
  readonly dropped: readonly string[];
  readonly files: readonly string[];
  readonly warnings?: readonly string[];
}> {
  const { root, plan, deps, only, config } = input;
  if (!deps.tokenEngine) throw new Error('UI presets require the token engine');
  const wholeTheme = !only.size || only.has('theme');
  const own = wholeTheme ? await readAppThemeState(root, config, plan.fs) : {};
  const wanted = wholeTheme ? input.settings ?? own.settings : undefined;
  // Known settings are written again for the new theme. A block without a record stays as it is.
  const preserveUnknown = !input.settings && own.unrecordedCss;
  if (wanted && !preserveUnknown && own.themeCss !== undefined) {
    const app = await createTokenContainment(root, plan.fs);
    const stylesheet = await app.resolve(`${config.aliases.assets}/tokens.css`);
    await plan.fs.writeFile(stylesheet.path, own.themeCss);
  }
  const output = new Set(await deps.tokenEngine.outputFiles());
  const files: string[] = [];
  const map = (path: string) => {
    const name = relative(resolve(root, TOKEN_ASSET_DIR), resolve(path)).replaceAll('\\', '/');
    return output.has(name) ? resolve(root, config.aliases.assets, name) : path;
  };
  const result = await buildAppTokens({
    root,
    preset: input.preset,
    force: input.force,
    preserveExistingTokensCss: wholeTheme,
  }, {
    tokenEngine: deps.tokenEngine,
    fs: {
      ...plan.fs,
      readFile: (path) => plan.fs.readFile(map(path)),
      exists: (path) => plan.fs.exists(map(path)),
      stat: (path) => plan.fs.stat(map(path)),
      ...(plan.fs.physicalPath
        ? { physicalPath: (path: string) => plan.fs.physicalPath!(map(path)) }
        : {}),
      writeFile: async (path, content) => {
        const font = basename(path) === 'fonts.json';
        if (only.size && !(font ? only.has('font') : only.has('theme'))) return;
        const target = map(path);
        files.push(relative(root, target).replaceAll('\\', '/'));
        await plan.fs.writeFile(target, content);
      },
    },
  });
  if (wholeTheme) {
    const project = await createTokenContainment(root, plan.fs);
    const previous = await readTokenConfig(root, plan.fs, project);
    let override = previous?.override;
    if (!override && !previous) {
      const conventional = (await project.resolve(TOKEN_OVERRIDE_FILE)).path;
      if (await plan.fs.exists(conventional)) override = TOKEN_OVERRIDE_FILE;
    }
    const configPath = (await project.resolve(TOKEN_CONFIG_FILE)).path;
    await plan.fs.writeFile(
      configPath,
      JSON.stringify(
        { ...previous, version: 1, preset: result.preset, ...(override ? { override } : {}) },
        null,
        2,
      ) + '\n',
    );
  }
  // A code without settings also drops the start mode and the fonts of the earlier look.
  const brand = wanted && !preserveUnknown
    ? await writeBrandTheme(root, config, wanted, { fs: plan.fs, tokenEngine: deps.tokenEngine })
    : undefined;
  const settings = brand?.settings ?? wanted;
  const earlier = wholeTheme ? Object.keys(own.settings ?? {}) : [];
  const warnings = [
    ...(result.warnings ?? []),
    ...(brand?.warnings ?? []),
    ...(!input.settings && earlier.length > 0
      ? [
        `Kept the settings of the app: ${
          earlier.join(', ')
        }. \`netscript ui:theme --reset\` drops them.`,
      ]
      : []),
    ...(input.settings && own.unrecordedCss
      ? [
        `The code replaced the brand settings in ${config.aliases.assets}/tokens.css. They had no record in components.json.`,
      ]
      : []),
  ];
  return {
    preset: result.preset,
    ...(settings ? { settings } : {}),
    dropped: earlier.filter((name) => !(name in (settings ?? {}))),
    files,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
