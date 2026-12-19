import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { type PathContainment, resolveContainedPath } from '../../paths/path-containment.ts';
import {
  parseUiRegistryJson,
  UI_CONFIG_FILE,
  UI_LOCK_FILE,
  type UiConfig,
  UiConfigSchema,
} from '../../../domain/ui/ui-config.ts';
import { uiContentHash, type UiLock, UiLockSchema } from '../../../domain/ui/ui-lock.ts';

/**
 * Resolve an app metadata file through the shared resolver before it is read or written, so a
 * metadata file linked out of the app is a `PathContainmentError` instead of foreign input.
 */
async function metadataPath(root: string, file: string, fs: FileSystemPort): Promise<string> {
  return (await resolveContainedPath(root, file, { fs })).path;
}

/** Read app settings without persisting defaults during a read-only query. */
export async function readUiConfig(root: string, fs: FileSystemPort): Promise<UiConfig> {
  const path = await metadataPath(root, UI_CONFIG_FILE, fs);
  return UiConfigSchema.parse(
    await fs.exists(path) ? parseUiRegistryJson(await fs.readFile(path)) : {},
  );
}

/** Missing history differs from an existing empty lock, which intentionally owns no items. */
export async function readUiLock(root: string, fs: FileSystemPort): Promise<UiLock | undefined> {
  const path = await metadataPath(root, UI_LOCK_FILE, fs);
  if (!await fs.exists(path)) return undefined;
  const lock = UiLockSchema.parse(parseUiRegistryJson(await fs.readFile(path)));
  for (const item of Object.values(lock.items)) {
    for (const file of item.files) {
      if (file.content !== undefined && await uiContentHash(file.content) !== file.hash) {
        throw new Error('Registry lock baseline hash mismatch');
      }
    }
  }
  return lock;
}

/** Bring the recorded state of the generated files up to date with what the app holds now. */
export async function recordManagedFiles(
  lock: UiLock,
  project: PathContainment,
  fs: FileSystemPort,
): Promise<void> {
  for (const item of Object.values(lock.items)) {
    for (const file of item.files.filter((file) => file.managed)) {
      const { path } = await project.resolve(file.target);
      if (!await fs.exists(path)) continue;
      file.content = await fs.readFile(path);
      file.hash = await uiContentHash(file.content);
    }
  }
}

/** Serialize validated app settings without resolving registry header templates. */
export async function writeUiConfig(
  root: string,
  config: UiConfig,
  fs: FileSystemPort,
): Promise<void> {
  const { settings, ...rest } = UiConfigSchema.parse(config);
  const path = await metadataPath(root, UI_CONFIG_FILE, fs);
  const content = { ...rest, ...(Object.keys(settings ?? {}).length > 0 ? { settings } : {}) };
  await fs.writeFile(path, JSON.stringify(content, null, 2) + '\n');
}

/** Write the app settings and the install history together. */
export async function writeUiMetadata(
  root: string,
  config: UiConfig,
  lock: UiLock,
  fs: FileSystemPort,
): Promise<void> {
  const lockPath = await metadataPath(root, UI_LOCK_FILE, fs);
  const items = Object.fromEntries(
    Object.entries(lock.items).map(([ref, item]) => [ref, {
      ...item,
      files: item.files.map(({ content, ...file }) => file.managed ? file : { ...file, content }),
    }]),
  );
  await writeUiConfig(root, config, fs);
  await fs.writeFile(
    lockPath,
    JSON.stringify(UiLockSchema.parse({ ...lock, items }), null, 2) + '\n',
  );
}
