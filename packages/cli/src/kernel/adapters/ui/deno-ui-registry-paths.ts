import { isAbsolute, relative, resolve } from '@std/path';
import type { UiRegistryPathPort } from '../../ports/ui-registry-port.ts';
import { resolvePhysicalPath } from '../runtime/file-system/physical-path.ts';

/** Check registry source and destination containment through existing filesystem links. */
export class DenoUiRegistryPaths implements UiRegistryPathPort {
  async assertContained(root: string, path: string): Promise<void> {
    const base = await resolvePhysicalPath(resolve(root));
    const target = await resolvePhysicalPath(resolve(path));
    const inside = relative(base, target);
    if (
      isAbsolute(inside) || inside === '..' || inside.startsWith('../') || inside.startsWith('..\\')
    ) {
      throw new Error('Registry path escapes the selected root through a filesystem link');
    }
  }
}
