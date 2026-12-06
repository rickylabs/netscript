import type { RenderedPluginRegistry } from '../../../../kernel/domain/plugin-generated-surface.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { PathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import { readInspectionFile } from '../../../../kernel/adapters/service/generated-surface-reader.ts';
import { pluginSurfaceMarker } from './plugin-registry-renderer.ts';

/**
 * Retire an inactive declared target only when its exact producer owns the existing bytes.
 *
 * Every removal path is resolved through the shared containment resolver before the first removal.
 */
export async function removeInactivePluginRegistries(
  project: PathContainment,
  registries: readonly RenderedPluginRegistry[],
  fs: FileSystemPort,
): Promise<void> {
  const inactive = [];
  for (const registry of registries) {
    if (registry.content === null) {
      inactive.push({ registry, path: (await project.resolve(registry.path)).path });
    }
  }
  for (const { registry, path } of inactive) {
    const bytes = await readInspectionFile(project.root.path, registry.path);
    if (!bytes) continue;
    const marker = new TextEncoder().encode(pluginSurfaceMarker(registry.plugin));
    if (marker.every((byte, index) => bytes[index] === byte)) await fs.remove(path);
  }
}
