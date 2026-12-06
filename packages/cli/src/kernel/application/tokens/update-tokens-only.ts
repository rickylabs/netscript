import { resolve } from '@std/path';
import { TOKEN_PRESET_FILE } from '../../domain/tokens/token-config.ts';
import { uiContentHash } from '../../domain/ui/ui-lock.ts';
import { createPathContainment } from '../paths/path-containment.ts';
import { readUiConfig, readUiLock, writeUiMetadata } from '../ui/v2/config-lock.ts';
import { uiTargetPath } from '../ui/v2/copy-files.ts';
import {
  canonicalUiRef,
  createUiRegistryClient,
  type UiRegistryDependencies,
} from '../ui/v2/registry-client.ts';
import { planUiWrites } from '../ui/v2/ui-write-plan.ts';
import { assertTokenApp, readTokenConfig } from './token-files.ts';

/** Input for updating only the managed token block of a Fresh application. */
export interface UpdateTokensOnlyInput {
  readonly root: string;
  /** Optional registry theme item name (e.g. `theme-seed` or `theme-studio-utility`). */
  readonly name?: string;
  /** Report changes without writing files. */
  readonly dryRun?: boolean;
}

/** Structured change report returned by `updateUiTokensOnly`. */
export interface UpdateTokensOnlyResult {
  readonly theme: string;
  readonly target: string;
  readonly dryRun: boolean;
  readonly changed: boolean;
  readonly wrappedLegacyFile: boolean;
  readonly preservedCustomCss: boolean;
  readonly addedTokens: readonly string[];
  readonly updatedTokens: readonly string[];
  readonly removedTokens: readonly string[];
  readonly keptTokens: readonly string[];
}

/**
 * Upgrade only the managed token block in an app's `assets/tokens.css`, keeping local token edits
 * (including in-place legacy overrides and brand blocks) intact and reporting what changed.
 *
 * Works both on v2 apps and on pre-marker <= 0.0.8 scaffolded apps without requiring a lock file.
 * Every file read and write is proven contained through `createPathContainment`.
 */
export async function updateUiTokensOnly(
  input: UpdateTokensOnlyInput,
  deps: UiRegistryDependencies,
): Promise<UpdateTokensOnlyResult> {
  const root = resolve(input.root);
  const project = await createPathContainment(root, { fs: deps.fs });
  await assertTokenApp(root, deps.fs, project);

  const config = await readUiConfig(root, deps.fs);
  const client = await createUiRegistryClient(config, deps);
  const lock = await readUiLock(root, deps.fs);

  let themeName: string;
  if (input.name) {
    themeName = canonicalUiRef(input.name);
  } else {
    const tokenConfig = await readTokenConfig(root, deps.fs, project);
    const catalog = await client.catalog();
    const hasTheme = (candidate: string) =>
      catalog.items.some((item) => item.name === candidate && item.type === 'registry:theme');

    let inferred: string | undefined;
    if (tokenConfig?.preset && hasTheme(`theme-${tokenConfig.preset}`)) {
      inferred = `theme-${tokenConfig.preset}`;
    }
    if (!inferred) {
      const presetPath = (
        await project.resolve(`${config.aliases.assets}/${TOKEN_PRESET_FILE}`)
      ).path;
      if (await deps.fs.exists(presetPath)) {
        try {
          const parsed = JSON.parse(await deps.fs.readFile(presetPath)) as { id?: unknown };
          if (typeof parsed.id === 'string' && hasTheme(`theme-${parsed.id}`)) {
            inferred = `theme-${parsed.id}`;
          }
        } catch {
          // Fall through to lock or default theme-seed.
        }
      }
    }
    if (!inferred && lock) {
      const lockedTheme = Object.entries(lock.items).find(([, entry]) =>
        entry.type === 'registry:theme'
      )?.[0];
      if (lockedTheme) inferred = lockedTheme;
    }
    themeName = inferred ?? 'theme-seed';
  }

  const resolvedTheme = await client.item(themeName);
  if (resolvedTheme.item.type !== 'registry:theme') {
    throw new Error(
      `--tokens-only only applies to registry:theme items (received '${themeName}' of type '${resolvedTheme.item.type}').`,
    );
  }

  const target = `${config.aliases.assets}/tokens.css`;
  const upstreamFile = resolvedTheme.files.find((file) =>
    file.target === '@assets/tokens.css' || uiTargetPath(root, file, config) === target
  );
  if (!upstreamFile) {
    throw new Error(`Registry theme '${themeName}' does not provide ${target}.`);
  }

  // Resolve target physically through the shared containment resolver before reading or writing.
  const contained = await project.resolve(target);
  if (!await deps.fs.exists(contained.path)) {
    throw new Error(
      `Missing ${target}. Run \`netscript ui:init\` or \`netscript ui:add ${themeName}\` first.`,
    );
  }
  const existingCss = await deps.fs.readFile(contained.path);
  const merged = deps.tokenEngine?.mergeManagedTokens
    ? await deps.tokenEngine.mergeManagedTokens(existingCss, upstreamFile.content)
    : (await import('@netscript/fresh-ui/tokens')).mergeManagedTokensCss(
      existingCss,
      upstreamFile.content,
    );
  const dryRun = Boolean(input.dryRun);

  if (!dryRun && merged.changed) {
    const plan = planUiWrites(root, deps.fs);
    await plan.fs.writeFile(contained.path, merged.css);
    if (lock) {
      const nextLock = structuredClone(lock);
      let lockTouched = false;
      for (const item of Object.values(nextLock.items)) {
        for (const file of item.files) {
          if (file.managed && file.target === target) {
            file.content = merged.css;
            file.hash = await uiContentHash(merged.css);
            lockTouched = true;
          }
        }
      }
      if (lockTouched) {
        await writeUiMetadata(root, config, nextLock, plan.fs);
      }
    }
    await plan.commit(deps.paths);
  }

  return {
    theme: themeName,
    target,
    dryRun,
    changed: merged.changed,
    wrappedLegacyFile: merged.wrappedLegacyFile,
    preservedCustomCss: merged.preservedCustomCss,
    addedTokens: merged.addedTokens,
    updatedTokens: merged.updatedTokens,
    removedTokens: merged.removedTokens,
    keptTokens: merged.keptTokens,
  };
}
