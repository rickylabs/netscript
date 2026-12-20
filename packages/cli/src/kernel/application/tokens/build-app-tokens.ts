import { THEME_DENSITY_PRESETS } from '@netscript/fresh-ui/token-config';
import { join } from '@std/path';
import {
  TOKEN_ASSET_DIR,
  TOKEN_OVERRIDE_FILE,
  TOKEN_PRESET_FILE,
} from '../../domain/tokens/token-config.ts';
import {
  type AppTokenDependencies,
  assertTokenApp,
  createTokenContainment,
  readTokenConfig,
  readTokenOverride,
  readTokenSources,
  tokenOutputFile,
} from './token-files.ts';

/** Return true when `deno.json` declares an API-only or headless NetScript project. */
export async function isHeadlessProject(
  root: string,
  fs: AppTokenDependencies['fs'],
): Promise<boolean> {
  const project = await createTokenContainment(root, fs);
  const denoJsonPath = (await project.resolve('deno.json')).path;
  if (await fs.exists(denoJsonPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(denoJsonPath)) as {
        readonly netscript?: { readonly apiOnly?: unknown; readonly headless?: unknown };
      };
      if (parsed.netscript?.apiOnly === true || parsed.netscript?.headless === true) {
        return true;
      }
    } catch {
      // Fall through to standard Fresh app validation below.
    }
  }
  return false;
}

/** Validate the entire build and prove every path before replacing generated application assets. */
export async function buildAppTokens(
  input: {
    readonly root: string;
    readonly preset?: string;
    readonly override?: string;
    readonly previews?: boolean;
    readonly guestTokens?: boolean;
    readonly apiOnly?: boolean;
    readonly headless?: boolean;
    readonly force?: boolean;
    readonly preserveExistingTokensCss?: boolean;
  },
  dependencies: AppTokenDependencies,
): Promise<{
  readonly preset: string;
  readonly files: readonly string[];
  readonly skipped?: boolean;
  readonly warnings?: readonly string[];
}> {
  const { fs, tokenEngine } = dependencies;
  if (input.apiOnly || input.headless || await isHeadlessProject(input.root, fs)) {
    return { preset: input.preset ?? 'none', files: [], skipped: true };
  }
  const project = await createTokenContainment(input.root, fs);
  await assertTokenApp(input.root, fs, project);
  const config = await readTokenConfig(input.root, fs, project);
  const defaults = await tokenEngine.defaults();
  let preset = input.preset ?? config?.preset;
  const presetPath = (await project.resolve(join(TOKEN_ASSET_DIR, TOKEN_PRESET_FILE))).path;
  if (!preset && await fs.exists(presetPath)) {
    const existing = JSON.parse(await fs.readFile(presetPath));
    if (typeof existing?.id !== 'string') throw new Error('Invalid generated theme-preset.json');
    preset = existing.id;
  }
  preset ??= defaults.preset;
  if (!defaults.presets.includes(preset)) throw new Error(`Unknown token preset: ${preset}`);
  let overridePath = input.override ?? config?.override;
  if (!overridePath && !config) {
    const conventional = (await project.resolve(TOKEN_OVERRIDE_FILE)).path;
    if (await fs.exists(conventional)) overridePath = TOKEN_OVERRIDE_FILE;
  }
  const sources = config?.sourceRoot
    ? await readTokenSources(input.root, config.sourceRoot, fs, project)
    : undefined;
  const override = await readTokenOverride(input.root, overridePath, fs, project);
  const outputFiles = input.guestTokens === false
    ? await tokenEngine.outputFiles(input.previews, { guestTokens: false })
    : await tokenEngine.outputFiles(input.previews);
  const files = outputFiles.map(tokenOutputFile);
  // Prove every planned output destination through the shared resolver before building or writing.
  const resolvedOutputs = await Promise.all(files.map((file) => project.resolve(file)));
  const buildOptions = {
    preset,
    sources,
    override,
    previews: input.previews,
    ...(input.guestTokens === false ? { guestTokens: false } : {}),
  };
  const result = await tokenEngine.build(buildOptions);
  for (const name of outputFiles) {
    if (typeof result.files[name] !== 'string') throw new Error(`Token engine omitted ${name}`);
  }
  const contents = outputFiles.map((name) => result.files[name]);
  const warnings: string[] = [];
  const tokensIndex = outputFiles.indexOf('tokens.css');
  let preservedBrandBlock = false;
  if (
    input.preserveExistingTokensCss !== false &&
    tokensIndex !== -1 &&
    await fs.exists(resolvedOutputs[tokensIndex].path)
  ) {
    const existingCss = await fs.readFile(resolvedOutputs[tokensIndex].path);
    const preserved = tokenEngine.preserveRebuiltTokens
      ? await tokenEngine.preserveRebuiltTokens(existingCss, contents[tokensIndex])
      : (await import('@netscript/fresh-ui/tokens')).preserveRebuiltTokensCss(
        existingCss,
        contents[tokensIndex],
      );
    if (!preserved.ok) {
      const reason = preserved.reason ??
        'Existing brand theme or app-owned markers in assets/tokens.css could not be preserved.';
      if (!input.force) {
        throw new Error(
          `${reason} Re-run with --force to replace assets/tokens.css (and re-apply \`netscript ui:theme\` if needed).`,
        );
      }
      warnings.push(
        `Warning: replacing assets/tokens.css because --force was set (${reason})`,
      );
    } else if (preserved.css !== undefined) {
      contents[tokensIndex] = preserved.css;
      preservedBrandBlock = preserved.preserved &&
        preserved.css.includes('netscript:brand-theme:start');
    }
  }
  const presetIndex = outputFiles.indexOf(TOKEN_PRESET_FILE);
  if (
    preservedBrandBlock &&
    presetIndex !== -1 &&
    await fs.exists(resolvedOutputs[presetIndex].path)
  ) {
    try {
      const existingPreset = JSON.parse(await fs.readFile(resolvedOutputs[presetIndex].path)) as {
        readonly id?: unknown;
        readonly fontImports?: unknown;
        readonly density?: unknown;
      };
      if (existingPreset.id === result.preset) {
        const rebuiltPreset = JSON.parse(contents[presetIndex]) as Record<string, unknown>;
        let changed = false;
        if (
          Array.isArray(existingPreset.fontImports) &&
          existingPreset.fontImports.every((entry) => typeof entry === 'string')
        ) {
          rebuiltPreset.fontImports = existingPreset.fontImports;
          changed = true;
        }
        if (
          typeof existingPreset.density === 'string' &&
          (THEME_DENSITY_PRESETS as readonly string[]).includes(existingPreset.density) &&
          existingPreset.density !== rebuiltPreset.density
        ) {
          rebuiltPreset.density = existingPreset.density;
          changed = true;
        }
        if (changed) {
          contents[presetIndex] = `${JSON.stringify(rebuiltPreset, null, 2)}\n`;
        }
      }
    } catch {
      // Malformed theme-preset.json is replaced cleanly by the fresh build output.
    }
  }
  for (let index = 0; index < files.length; index++) {
    await fs.writeFile(
      resolvedOutputs[index].path,
      contents[index],
    );
  }
  return {
    preset: result.preset,
    files,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
