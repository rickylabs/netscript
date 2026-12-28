import { join, relative } from '@std/path';
import type { DbEngine } from '../../../../kernel/domain/db-engine.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ResolvedPluginSchemaFragment } from '../../../../kernel/adapters/plugin/db-integration.ts';
import {
  fetchJsrPackageSchemaFragments,
  type JsrPackageFileFetcher,
} from '../../../infra/jsr/verify-jsr-package-integrity.ts';
import type { ResolvedPluginBeforePlanning } from './install-plugin.ts';

const DRIZZLE_SPACE_FILES = [
  'dto.ts',
  'migrations.generated.ts',
  'schema.ts',
  'space.generated.ts',
] as const;

/** Determine whether a plugin declares database space contributions for installation. */
export function requiresPackageSchemaFragments(plugin: ResolvedPluginBeforePlanning): boolean {
  return plugin.descriptor.manifest.capabilities.hasDatabaseMigrations === true;
}

/** Read dialect-matched Drizzle space files from local source or SHA-256 verified JSR package metadata. */
export async function resolvePluginSchemaFragments(
  plugin: ResolvedPluginBeforePlanning,
  targetEngine: DbEngine,
  fs: FileSystemPort,
  fetcher?: JsrPackageFileFetcher,
): Promise<readonly ResolvedPluginSchemaFragment[]> {
  if (!requiresPackageSchemaFragments(plugin)) return [];
  if (plugin.source.kind === 'jsr') {
    return await fetchJsrPackageSchemaFragments(plugin.descriptor, targetEngine, fetcher);
  }
  const dialectDir = targetEngine === 'turso' ? 'sqlite' : targetEngine;
  const spaceDir = join(plugin.source.path, 'database', dialectDir);
  if (!await fs.exists(spaceDir)) return [];
  const fragments: ResolvedPluginSchemaFragment[] = [];
  for (const fileName of DRIZZLE_SPACE_FILES) {
    const fullPath = join(spaceDir, fileName);
    if (!await fs.exists(fullPath)) continue;
    fragments.push({
      path: relative(plugin.source.path, fullPath).replaceAll('\\', '/'),
      content: await fs.readFile(fullPath),
    });
  }
  return fragments.sort((left, right) => left.path.localeCompare(right.path));
}
