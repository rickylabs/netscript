import { BRAND_RADIUS_PRESETS, type BrandRadiusPreset } from '@netscript/fresh-ui/token-config';
import type { BrandThemeResult } from '@netscript/fresh-ui/tokens';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { createPathContainment } from '../paths/path-containment.ts';
import { readUiConfig } from '../ui/v2/config-lock.ts';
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
  readonly radius?: BrandRadiusPreset;
  readonly font?: string;
  readonly dryRun?: boolean;
}

/** Validated outcome of `applyBrandTheme`. */
export interface ApplyBrandThemeResult {
  readonly target: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  readonly brand: BrandThemeResult;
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

/**
 * Apply brand settings (`--primary`, `--primary-dark`, `--radius`, `--font`) to an application's
 * `assets/tokens.css`. Every other token stays. Roles that would miss their WCAG AA contrast take
 * the closest passing shade before any write. Never adds a theme item or changes other files.
 */
export async function applyBrandTheme(
  input: ApplyBrandThemeInput,
  dependencies: ApplyBrandThemeDependencies,
): Promise<ApplyBrandThemeResult> {
  if (
    input.primary === undefined && input.primaryDark === undefined &&
    input.radius === undefined && input.font === undefined
  ) {
    throw new Error(
      'Specify at least one brand setting: --primary <color>, --primary-dark <color>, --radius sharp|default|soft, or --font <family>.',
    );
  }
  if (input.radius !== undefined) {
    parseBrandRadiusPreset(input.radius);
  }

  const { fs, tokenEngine } = dependencies;
  const project = await createPathContainment(input.root, { fs });
  await assertTokenApp(input.root, fs, project);

  const config = await readUiConfig(input.root, fs);
  const target = `${config.aliases.assets}/tokens.css`;
  const contained = await project.resolve(target);
  if (!await fs.exists(contained.path)) {
    throw new Error(
      `Missing ${target}. Run \`netscript ui:init\` or \`netscript tokens build\` first.`,
    );
  }
  const preset = await resolveRecordedAppPreset(input.root, fs, project, config.aliases.assets);
  const existingCss = await fs.readFile(contained.path);

  const brandInput = {
    existingCss,
    ...(preset ? { preset } : {}),
    primary: input.primary,
    primaryDark: input.primaryDark,
    radius: input.radius,
    font: input.font,
  };
  const brand = tokenEngine?.generateBrandTheme
    ? await tokenEngine.generateBrandTheme(brandInput)
    : (await import('@netscript/fresh-ui/tokens')).generateBrandTheme(brandInput);

  const changed = brand.css !== existingCss;
  const dryRun = Boolean(input.dryRun);
  if (!dryRun && changed) {
    const plan = planUiWrites(input.root, fs);
    await plan.fs.writeFile(contained.path, brand.css);
    await plan.commit(dependencies.paths);
  }

  return { target, dryRun, changed, brand };
}
