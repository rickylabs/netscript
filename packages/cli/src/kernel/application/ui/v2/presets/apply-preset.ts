import { componentForms, type ThemeSettings } from '@netscript/fresh-ui/token-config';
import { stageRuntimeSettings } from '../../../tokens/runtime-settings.ts';
import { resolve } from '@std/path';
import { type ResolvedUiPreset, resolveUiPreset } from './resolve-preset.ts';
import { applyRemoteUiPreset } from './apply-remote-preset.ts';
import { UI_DEFAULT_ICON_LIBRARY, type UiThemeSettings } from '../../../../domain/ui/ui-config.ts';
import type { UiReferencePreset } from '../../../../domain/ui/ui-preset.ts';
import { uiContentHash } from '../../../../domain/ui/ui-lock.ts';
import { readUiConfig, readUiLock, recordManagedFiles, writeUiMetadata } from '../config-lock.ts';
import { prepareUiRegistryInstall, UiRegistryConflictError } from '../install-registry.ts';
import { createUiRegistryClient, type UiRegistryDependencies } from '../registry-client.ts';
import { syncFormStyles } from '../../../tokens/form-styles.ts';
import { stageUiPresetTokens } from './preset-tokens.ts';
import { findThemeItem, themeStyleChange } from './theme-style.ts';
import { planUiWrites } from '../ui-write-plan.ts';
import { createPathContainment } from '../../../paths/path-containment.ts';

/** The app records the icon library separately from its other settings. */
function brandSettings({ icons: _icons, ...brand }: ThemeSettings): UiThemeSettings {
  return brand;
}

/** What a theme code dropped from the app, and what `--only` left out of the code. */
function themeCodeNotes(
  { icons, ...brand }: ThemeSettings,
  only: ReadonlySet<string>,
  earlier: { readonly iconLibrary: string; readonly dropped: readonly string[] },
): readonly string[] {
  const resetsIcons = !only.size && !icons && earlier.iconLibrary !== UI_DEFAULT_ICON_LIBRARY;
  const dropped = [...earlier.dropped, ...(resetsIcons ? ['icons'] : [])];
  const skipped = only.size
    ? [...(only.has('theme') ? [] : Object.keys(brand)), ...(icons ? ['icons'] : [])]
    : [];
  return [
    ...(dropped.length > 0
      ? [
        `These settings are not in the code, so the app has the values of the theme again: ${
          dropped.join(', ')
        }.`,
      ]
      : []),
    ...(skipped.length > 0
      ? [
        `--only ${[...only].join(',')} left out these settings of the code: ${skipped.join(', ')}.`,
      ]
      : []),
  ];
}

/** Preset selection and initialization share one preflighted application mutation. */
export interface UiPresetApplyInput {
  readonly root: string;
  readonly preset: string;
  readonly only?: string;
  readonly initializeNames?: readonly string[];
  readonly force?: boolean;
}

/** Apply a theme, its component style and a font. `only` leaves the component style as it is. */
export async function applyUiPreset(
  input: UiPresetApplyInput,
  deps: UiRegistryDependencies,
  resolved?: ResolvedUiPreset,
) {
  const root = resolve(input.root);
  const selection = resolved ?? await resolveUiPreset(input.preset, deps);
  if (selection.kind === 'remote') {
    return await applyRemoteUiPreset(input, selection.url, selection.deps);
  }
  const preset = selection.preset;
  // A theme code holds the whole look. The other forms name parts and leave the rest of the app.
  const parts: Partial<UiReferencePreset> = preset.version === 2
    ? { iconLibrary: preset.settings.icons ?? UI_DEFAULT_ICON_LIBRARY }
    : preset;
  const only = new Set(input.only?.split(',').map((part) => part.trim()) ?? []);
  if ([...only].some((part) => part !== 'theme' && part !== 'font')) {
    throw new Error('--only accepts theme,font');
  }
  const theme = !only.size || only.has('theme');
  const font = !only.size || only.has('font');
  const plan = planUiWrites(root, deps.fs);
  const staged = { ...deps, fs: plan.fs };
  if (input.initializeNames) {
    const initial = await prepareUiRegistryInstall({
      root,
      names: input.initializeNames,
      strict: true,
    }, staged);
    await initial.plan.commit();
  }
  let config = await readUiConfig(root, plan.fs);
  const client = await createUiRegistryClient(config, deps);
  const styleRef = only.size
    ? undefined
    : parts.style ?? await themeStyleChange(client, preset.theme, config);
  if (styleRef) {
    const style = await client.item(styleRef);
    if (style.item.type !== 'registry:style' || !style.item.meta?.components) {
      throw new Error('Preset style must declare a registry:style component source map');
    }
    const install = await prepareUiRegistryInstall({
      root,
      names: [styleRef],
      strict: true,
      replaceManaged: false,
    }, staged).catch((error) => {
      if (!(error instanceof UiRegistryConflictError)) throw error;
      throw new UiRegistryConflictError(
        error.files,
        error.diffs,
        `The component style ${styleRef} changes these files. Take it over by hand, or use --only theme,font to keep the components as they are.`,
      );
    });
    await install.plan.commit();
    config = install.config;
  }
  let files: readonly string[] = [];
  let warnings: readonly string[] = [];
  let tokenOwner: string | undefined;
  if (preset.theme && (theme || (font && !parts.font))) {
    // Compilation and docs are staged together; any bad token/docs input leaves all files intact.
    const result = await stageUiPresetTokens({
      root,
      preset: preset.theme,
      only,
      config,
      plan,
      deps,
      force: input.force,
      ...(preset.version === 2 ? { settings: brandSettings(preset.settings) } : {}),
    });
    files = result.files;
    warnings = [
      ...(result.warnings ?? []),
      ...(preset.version === 2
        ? themeCodeNotes(preset.settings, only, {
          iconLibrary: config.iconLibrary,
          dropped: result.dropped,
        })
        : []),
    ];
    if (theme) {
      // Without a block in the stylesheet, a record of earlier settings is out of date.
      config = { ...config, settings: result.settings };
      const found = await findThemeItem(client, result.preset);
      if (!found) throw new Error(`No registry theme documents for preset: ${result.preset}`);
      const resolved = await client.item(found.item.name);
      tokenOwner = resolved.ref;
      const docs = resolved.files.filter((file) =>
        file.target?.startsWith('.agents/skills/fresh-ui-theme-') ||
        file.target === '@assets/styles.css'
      );
      const install = await prepareUiRegistryInstall({
        root,
        names: [resolved.ref],
        config,
        strict: true,
        replaceManaged: false,
        entries: [{
          ...resolved,
          item: { ...resolved.item, registryDependencies: [] },
          files: docs,
          resolvedDependencies: [],
        }],
      }, staged);
      await install.plan.commit();
    }
  }
  if (font && parts.font) {
    const entries = await client.resolve([parts.font]);
    if (
      entries.find((entry) => entry.ref === parts.font)?.item.type !== 'registry:font' ||
      entries.some((entry) => !['registry:font', 'registry:file'].includes(entry.item.type))
    ) throw new Error('Preset font must resolve only font and file registry items');
    const install = await prepareUiRegistryInstall({
      root,
      names: [parts.font],
      config,
      entries,
      strict: true,
    }, staged);
    await install.plan.commit();
  }
  if (!only.size && parts.iconLibrary) config = { ...config, iconLibrary: parts.iconLibrary };
  const lock = await readUiLock(root, plan.fs) ?? { version: 1, items: {} };
  // Lock baselines re-read app files, so each one is located through the shared resolver first.
  const project = await createPathContainment(root, { fs: plan.fs });
  if (tokenOwner) {
    // A first install needs the theme's base imports before the app-owned form sheets.
    if (config.settings) {
      await syncFormStyles(
        project,
        plan.fs,
        config.aliases.assets,
        componentForms(config.settings),
      );
    }
    for (const target of files) {
      for (const [ref, item] of Object.entries(lock.items)) {
        if (ref !== tokenOwner) item.files = item.files.filter((file) => file.target !== target);
      }
      const content = await plan.fs.readFile((await project.resolve(target)).path);
      const owner = lock.items[tokenOwner];
      owner.files = owner.files.filter((file) => file.target !== target);
      owner.files.push({ target, content, hash: await uiContentHash(content), managed: true });
    }
  }
  if (theme) {
    const runtime = await stageRuntimeSettings(root, config, plan.fs);
    if (runtime) files = [...files, runtime];
  }
  await recordManagedFiles(lock, project, plan.fs);
  await writeUiMetadata(root, config, lock, plan.fs);
  await plan.commit(deps.paths);
  return {
    preset,
    style: config.style,
    files,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
