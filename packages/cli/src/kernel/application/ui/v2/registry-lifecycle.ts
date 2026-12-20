import { z } from 'zod';
import { parseUiRegistryJson } from '../../../domain/ui/ui-config.ts';
import { uiContentHash, uiFileDiff } from '../../../domain/ui/ui-lock.ts';
import { createPathContainment } from '../../paths/path-containment.ts';
import { importEntryForDependency } from '../registry-deno-json.ts';
import {
  listUiRegistryItems,
  removeUiRegistryItem,
  survivingRegistryDependents,
  updateUiRegistryItems,
} from '../registry.ts';
import { uiTargetPath } from './copy-files.ts';
import { readUiConfig, readUiLock, writeUiMetadata } from './config-lock.ts';
import { installUiRegistry } from './install-registry.ts';
import { reconcileUiStyles } from './registry-effects.ts';
import {
  canonicalUiRef,
  createUiRegistryClient,
  type UiRegistryDependencies,
} from './registry-client.ts';
import { isUiManagedCoreFile } from './style-history.ts';
import { currentUiItems } from './theme-history.ts';
import { planUiWrites } from './ui-write-plan.ts';

/** Update only baseline-matching copies; an existing empty lock never falls back to file discovery. */
export async function updateUiRegistry(
  root: string,
  requested: readonly string[],
  deps: UiRegistryDependencies,
): Promise<{ readonly updated: readonly string[]; readonly drifted: readonly string[] }> {
  // `@netscript/fresh-ui/card` updates the item `ui:add` locked as `card`, and vice versa.
  const names = [...new Set(requested.map(canonicalUiRef))];
  const lock = await readUiLock(root, deps.fs);
  const installed = new Set(Object.keys(lock?.items ?? {}));
  const remoteMembers = new Map<string, readonly string[]>();
  if (lock && names.some((name) => !installed.has(name))) {
    const config = await readUiConfig(root, deps.fs);
    const client = await createUiRegistryClient(config, deps);
    if (installed.size) {
      for (const collection of await client.collections()) {
        if (
          collection.items.length > 0 &&
          collection.items.every((name) => Object.hasOwn(lock.items, name))
        ) installed.add(collection.name);
      }
    }
    for (const name of names) {
      if (installed.has(name) || !name.startsWith('@')) continue;
      // A first-party pack collection is `<pack>/<collection>`; a remote one is `@name/<collection>`.
      const pack = deps.packs?.find((entry) =>
        name.startsWith(`${entry.namespace}/`) &&
        !name.slice(entry.namespace.length + 1).includes('/')
      );
      // A three-segment ref is pack-shaped; an unregistered pack never falls through to `@name`.
      if (!pack && name.split('/').length > 2) {
        throw new Error(`Unknown registry pack: ${name.slice(0, name.lastIndexOf('/'))}`);
      }
      const namespace = pack?.namespace ?? name.split('/')[0];
      if (!pack && !Object.hasOwn(config.registries, namespace)) continue;
      const collection = (await client.collections(namespace)).find((entry) => entry.name === name);
      if (!collection) {
        throw new Error(
          `Registry item '${name}' is not installed and no remote collection matches. Use ui:add first.`,
        );
      }
      const members = collection.items.filter((ref) => Object.hasOwn(lock.items, ref));
      if (!members.length) {
        throw new Error(`Registry collection '${name}' has no installed items. Use ui:add first.`);
      }
      remoteMembers.set(name, members);
      installed.add(name);
    }
  }
  if (!lock && names.length) {
    const legacy = await listUiRegistryItems(root, deps.fs, { includePartial: true });
    for (const item of legacy.items) if (item.installed) installed.add(item.name);
    for (const collection of legacy.collections) {
      if (collection.items.some((name) => installed.has(name))) installed.add(collection.name);
    }
  }
  for (const name of names) {
    if (!installed.has(name)) {
      throw new Error(`Registry item '${name}' is not installed. Use ui:add to install it first.`);
    }
  }
  if (!lock) return await updateUiRegistryItems(root, names, deps.fs);
  const selected = names.length
    ? [...new Set(names.flatMap((name) => remoteMembers.get(name) ?? [name]))]
    : currentUiItems(lock);
  if (!selected.length) return { updated: [], drifted: [] };
  const result = await installUiRegistry({
    root,
    names: selected,
    replaceManaged: false,
    selectStyle: false,
  }, deps);
  return { updated: result.copiedFiles, drifted: result.drifted };
}

/** Remove owned copies and lock entries, preserving shared files and app-modified dependencies. */
export async function removeUiRegistry(
  root: string,
  requested: string,
  deps: UiRegistryDependencies,
): Promise<readonly string[]> {
  const ref = canonicalUiRef(requested);
  const previous = await readUiLock(root, deps.fs);
  if (!previous) return await removeUiRegistryItem(root, ref, deps.fs);
  const entry = previous.items[ref];
  if (!entry) throw new Error(`Registry item '${ref}' is not installed.`);
  const dependents = Object.entries(previous.items).filter(([name, item]) =>
    name !== ref && item.registryDependencies.includes(ref)
  ).map(([name]) => name);
  if (dependents.length) {
    throw new Error(`Registry item is still required by: ${dependents.join(', ')}`);
  }
  const config = await readUiConfig(root, deps.fs);
  // Every copy this removal reads or deletes is located through the shared resolver.
  const project = await createPathContainment(root, { fs: deps.fs });
  // The lock records only what this installer wrote. A built-in dependent copied outside it (by
  // the legacy installer or by hand) still imports the seam, so its surviving copies block too.
  // Namespaced items keep the lock check alone, so removal never needs a remote registry.
  if (!ref.startsWith('@')) {
    const client = await createUiRegistryClient(config, deps);
    const untracked = await survivingRegistryDependents(
      (await client.catalog()).items,
      ref,
      (file) => uiTargetPath(root, file, config),
      async (target) => deps.fs.exists((await project.resolve(target)).path),
      (name) => !Object.hasOwn(previous.items, name),
    );
    if (untracked.length) {
      throw new Error(`Registry item is still required by: ${untracked.join(', ')}`);
    }
  }
  const lock = structuredClone(previous);
  delete lock.items[ref];
  const plan = planUiWrites(root, deps.fs);
  const removed: string[] = [];
  const edited: string[] = [];
  for (const file of entry.files) {
    if (isUiManagedCoreFile(file)) continue;
    if (
      Object.values(lock.items).some((item) =>
        item.files.some((other) => other.target === file.target)
      )
    ) continue;
    const { path } = await project.resolve(file.target);
    if (!await deps.fs.exists(path)) continue;
    const content = await deps.fs.readFile(path);
    if (!file.managed && await uiContentHash(content) !== file.hash) {
      edited.push(`${file.target}\n${uiFileDiff(file.content ?? content, content, file.target)}`);
      continue;
    }
    await plan.fs.remove(path);
    removed.push(path);
  }
  if (edited.length) {
    throw new Error(`Refusing removal of edited registry copies:\n${edited.join('\n')}`);
  }
  const denoPath = (await project.resolve('deno.json')).path;
  if (await plan.fs.exists(denoPath)) {
    const settings = z.object({ imports: z.record(z.string(), z.string()).optional() })
      .passthrough().parse(parseUiRegistryJson(await plan.fs.readFile(denoPath)));
    for (const dependency of entry.dependencies ?? []) {
      const importEntry = importEntryForDependency(
        /^(npm:|jsr:)/.test(dependency) ? dependency : `npm:${dependency}`,
      );
      if (!importEntry) continue;
      const shared = Object.values(lock.items).some((item) =>
        (item.dependencies ?? []).some((other) =>
          importEntryForDependency(/^(npm:|jsr:)/.test(other) ? other : `npm:${other}`)?.key ===
            importEntry.key
        )
      );
      if (!shared && settings.imports?.[importEntry.key] === importEntry.value) {
        delete settings.imports[importEntry.key];
      }
    }
    await plan.fs.writeFile(denoPath, JSON.stringify(settings, null, 2) + '\n');
  }
  await reconcileUiStyles(root, config, previous, lock, plan.fs);
  await writeUiMetadata(root, config, lock, plan.fs);
  await plan.commit(deps.paths);
  return removed;
}
