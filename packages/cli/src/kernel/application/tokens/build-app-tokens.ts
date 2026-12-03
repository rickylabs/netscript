import { join } from '@std/path';
import {
  TOKEN_ASSET_DIR,
  TOKEN_OVERRIDE_FILE,
  TOKEN_PRESET_FILE,
} from '../../domain/tokens/token-config.ts';
import {
  type AppTokenDependencies,
  appTokenPath,
  assertTokenApp,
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
  const denoJsonPath = join(root, 'deno.json');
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

/** Validate the entire build before replacing the declared generated application assets. */
export async function buildAppTokens(
  input: {
    readonly root: string;
    readonly preset?: string;
    readonly override?: string;
    readonly previews?: boolean;
    readonly guestTokens?: boolean;
    readonly apiOnly?: boolean;
    readonly headless?: boolean;
  },
  dependencies: AppTokenDependencies,
): Promise<{
  readonly preset: string;
  readonly files: readonly string[];
  readonly skipped?: boolean;
}> {
  const { fs, tokenEngine } = dependencies;
  if (input.apiOnly || input.headless || await isHeadlessProject(input.root, fs)) {
    return { preset: input.preset ?? 'none', files: [], skipped: true };
  }
  await assertTokenApp(input.root, fs);
  const config = await readTokenConfig(input.root, fs);
  const defaults = await tokenEngine.defaults();
  let preset = input.preset ?? config?.preset;
  const presetPath = join(input.root, TOKEN_ASSET_DIR, TOKEN_PRESET_FILE);
  if (!preset && await fs.exists(presetPath)) {
    const existing = JSON.parse(await fs.readFile(presetPath));
    if (typeof existing?.id !== 'string') throw new Error('Invalid generated theme-preset.json');
    preset = existing.id;
  }
  preset ??= defaults.preset;
  if (!defaults.presets.includes(preset)) throw new Error(`Unknown token preset: ${preset}`);
  const overridePath = input.override ?? config?.override ??
    (!config && await fs.exists(join(input.root, TOKEN_OVERRIDE_FILE))
      ? TOKEN_OVERRIDE_FILE
      : undefined);
  const sources = config?.sourceRoot
    ? await readTokenSources(input.root, config.sourceRoot, fs)
    : undefined;
  const override = await readTokenOverride(input.root, overridePath, fs);
  const buildOptions = {
    preset,
    sources,
    override,
    previews: input.previews,
    ...(input.guestTokens === false ? { guestTokens: false } : {}),
  };
  const result = await tokenEngine.build(buildOptions);
  const outputFiles = input.guestTokens === false
    ? await tokenEngine.outputFiles(input.previews, { guestTokens: false })
    : await tokenEngine.outputFiles(input.previews);
  for (const name of outputFiles) {
    if (typeof result.files[name] !== 'string') throw new Error(`Token engine omitted ${name}`);
    appTokenPath(input.root, tokenOutputFile(name));
  }
  const files = outputFiles.map(tokenOutputFile);
  for (let index = 0; index < files.length; index++) {
    await fs.writeFile(
      appTokenPath(input.root, files[index]),
      result.files[outputFiles[index]],
    );
  }
  return { preset: result.preset, files };
}
