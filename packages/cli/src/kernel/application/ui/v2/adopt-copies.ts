import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { uiContentHash, type UiLock } from '../../../domain/ui/ui-lock.ts';
import type { UiConfig } from '../../../domain/ui/ui-config.ts';
import type { PathContainment } from '../../paths/path-containment.ts';
import { planUiCopies, uiTargetPath } from './copy-files.ts';
import { registryCssFiles } from './registry-effects.ts';
import type { UiRegistryClient, UiResolvedItem } from './registry-client.ts';
import { resolveUiStyleSources } from './style-sources.ts';

/** One lock entry for an installed item and the baselines of its files. */
export async function uiLockItem(
  entry: UiResolvedItem,
  input: {
    readonly files: UiLock['items'][string]['files'];
    readonly requested: boolean;
    readonly componentStyle: boolean;
    readonly cssImports: readonly string[];
    readonly registryDependencies: readonly string[];
  },
): Promise<UiLock['items'][string]> {
  return {
    source: entry.source,
    sourceHash: await uiContentHash(JSON.stringify({ ...entry.item, files: entry.files })),
    type: entry.item.type,
    ...(input.componentStyle ? { componentStyle: true } : {}),
    requested: input.requested,
    files: [...input.files],
    registryDependencies: [...input.registryDependencies],
    dependencies: [
      ...(entry.item.dependencies ?? []),
      ...(entry.item.devDependencies ?? []),
      ...(entry.item.font?.dependency ? [entry.item.font.dependency] : []),
    ],
    cssImports: [...input.cssImports],
  };
}

/**
 * Add the components of an app that its install history does not know, because they were copied
 * without one. Returns the history as it is when there are none.
 *
 * The baseline of a file is what this version of the registry installs for the style that the app
 * has now, which is not yet the configured one while the style changes. A copy that differs from it
 * counts as edited, also when it only comes from an earlier version. A component without all of its
 * files is the app's own by now, so it is left alone.
 */
export async function adoptUiCopies(input: {
  readonly root: string;
  readonly config: UiConfig;
  readonly client: UiRegistryClient;
  readonly fs: FileSystemPort;
  readonly project: PathContainment;
  readonly previous?: UiLock;
}): Promise<UiLock | undefined> {
  const { root, client, fs, project, previous } = input;
  const config = { ...input.config, style: previous?.appliedStyle ?? input.config.style };
  const owned = new Set(
    Object.values(previous?.items ?? {}).flatMap((item) => item.files.map((file) => file.target)),
  );
  const present = new Set<string>();
  for (const item of (await client.catalog()).items) {
    if (item.type === 'registry:theme' || item.meta?.components || previous?.items[item.name]) {
      continue;
    }
    const targets = (item.files ?? []).map((file) => uiTargetPath(root, file, config));
    if (targets.every((target) => owned.has(target))) continue;
    const found = await Promise.all(
      targets.map(async (target) => fs.exists((await project.resolve(target)).path)),
    );
    if (found.every(Boolean)) present.add(item.name);
  }
  if (present.size === 0) return previous;
  const { entries } = await resolveUiStyleSources({
    client,
    config,
    names: [...present],
    selectStyle: false,
  });
  const copies = planUiCopies(root, entries, config);
  const css = await registryCssFiles(root, entries, copies, config);
  const lock: UiLock = structuredClone(
    previous ?? { version: 1, appliedStyle: config.style, items: {} },
  );
  for (const entry of entries) {
    if (!present.has(entry.ref)) continue;
    const files = [];
    for (const { target, content, managed } of copies.filter((copy) => copy.owner === entry.ref)) {
      files.push({ target, content, managed, hash: await uiContentHash(content) });
    }
    lock.items[entry.ref] = await uiLockItem(entry, {
      files,
      requested: true,
      componentStyle: false,
      cssImports: css.imports.get(entry.ref) ?? [],
      registryDependencies: (entry.resolvedDependencies ?? []).filter((ref) =>
        present.has(ref) || previous?.items[ref] !== undefined
      ),
    });
  }
  return lock;
}
