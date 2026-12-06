import { relative, resolve } from '@std/path';
import { resolveContainedPath } from '../../application/paths/path-containment.ts';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { resolvePhysicalPath } from '../runtime/file-system/physical-path.ts';

const physicalFileSystem = { physicalPath: resolvePhysicalPath };

/**
 * Check registry source and destination containment through existing filesystem links.
 *
 * The decision is made by the shared path-containment resolver, so this port and every other
 * containment check in the CLI apply the same rules.
 */
export class DenoUiRegistryPaths implements UiRegistryPathPort {
  async assertContained(root: string, path: string): Promise<void> {
    const base = resolve(root);
    // The root itself relativizes to '' (invalid); '.' reports it as an `escape` to the root.
    const target = relative(base, resolve(path)) || '.';
    await resolveContainedPath(base, target, { fs: physicalFileSystem });
  }
}
