import { relative, resolve } from '@std/path';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { createPathContainment } from '../../paths/path-containment.ts';
import type { UiRegistryPathPort } from '../../../ports/ui-registry-port.ts';

/** An application write plan shared by registry and the existing token builder. */
export interface UiWritePlan {
  readonly fs: FileSystemPort;
  readonly writes: Map<string, string>;
  readonly removals: Set<string>;
  /**
   * Prove every staged destination with the shared path-containment resolver, then execute the
   * planned mutations. `paths` is an optional extra guard; nothing is written if any check fails.
   */
  commit(paths?: UiRegistryPathPort): Promise<void>;
}

/** Stage injected filesystem effects so conflicts or compiler errors leave the app untouched. */
export function planUiWrites(root: string, inner: FileSystemPort): UiWritePlan {
  const writes = new Map<string, string>();
  const removals = new Set<string>();
  const directories = new Set<string>();
  const fs: FileSystemPort = {
    readFile: (path) =>
      removals.has(resolve(path))
        ? Promise.reject(new Error('File removed by registry plan'))
        : writes.has(resolve(path))
        ? Promise.resolve(writes.get(resolve(path))!)
        : inner.readFile(path),
    writeFile: (path, content) => {
      removals.delete(resolve(path));
      writes.set(resolve(path), content);
      return Promise.resolve();
    },
    exists: (path) =>
      Promise.resolve(writes.has(resolve(path)) || directories.has(resolve(path))).then((staged) =>
        removals.has(resolve(path)) ? false : staged || inner.exists(path)
      ),
    stat: (path) =>
      removals.has(resolve(path))
        ? Promise.reject(new Error('File removed by registry plan'))
        : directories.has(resolve(path))
        ? Promise.resolve({ isFile: false, isDirectory: true })
        : writes.has(resolve(path))
        ? Promise.resolve({ isFile: true, isDirectory: false })
        : inner.stat(path),
    createDir: (path) => {
      directories.add(resolve(path));
      return Promise.resolve();
    },
    readDir: (path) => inner.readDir(path),
    walk: (path) => inner.walk(path),
    remove: (path) => {
      writes.delete(resolve(path));
      removals.add(resolve(path));
      return Promise.resolve();
    },
    copy: async (from, to) => {
      await fs.writeFile(to, await fs.readFile(from));
    },
    // A staged path lands wherever the real filesystem would put it.
    ...(inner.physicalPath ? { physicalPath: (path: string) => inner.physicalPath!(path) } : {}),
  };
  return {
    fs,
    writes,
    removals,
    commit: async (paths) => {
      const project = await createPathContainment(root, { fs: inner });
      const prove = async (path: string) => {
        // The root itself relativizes to '' (invalid); '.' reports it as the escape it is.
        await project.resolve(relative(project.root.path, path) || '.');
        if (paths) await paths.assertContained(root, path);
      };
      // Each set is proven on its own: creating the root itself is a no-op and is the only
      // exemption, so a staged write or removal of the root is still refused by the resolver.
      for (const path of directories) if (path !== project.root.path) await prove(path);
      for (const path of writes.keys()) await prove(path);
      for (const path of removals) await prove(path);
      for (const directory of directories) await inner.createDir(directory);
      for (const [path, content] of writes) await inner.writeFile(path, content);
      for (const path of removals) if (await inner.exists(path)) await inner.remove(path);
    },
  };
}
