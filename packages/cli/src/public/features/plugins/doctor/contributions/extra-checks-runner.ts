/**
 * Shared read-only `extraChecks` runner and contained command context for `plugin doctor`.
 *
 * Reuses the shipped `DoctorCheckSpec` contract from `@netscript/plugin/adapter` so both
 * plugin-contributed doctor checks and host contribution checks execute through one read-only
 * runner with zero parallel diagnostics framework.
 *
 * @module
 */

import type { DoctorCheckSpec, PluginCommandContext } from '@netscript/plugin/adapter';
import { createPathContainment } from '../../../../../kernel/application/paths/path-containment.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { PluginDoctorCheck } from '../doctor-plugin-use-case.ts';

/** Standard error thrown whenever a doctor check attempts a filesystem write. */
export const DOCTOR_READ_ONLY_ERROR = 'Doctor checks are read-only.';

/**
 * Create a strictly read-only, path-contained `PluginCommandContext` for doctor checks.
 *
 * Every `readText` and `exists` call is verified against `createPathContainment(projectRoot)` so
 * symbolic links and parent traversals never read outside the project; `writeText` always rejects.
 */
export async function createReadOnlyDoctorContext(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<PluginCommandContext> {
  const containment = await createPathContainment(projectRoot, { fs });
  return {
    workspaceRoot: containment.root.path,
    options: {},
    config: {},
    dryRun: true,
    fileSystem: {
      readText: async (path: string): Promise<string> => {
        const contained = await containment.resolve(path);
        return await fs.readFile(contained.path);
      },
      writeText: (): Promise<void> => Promise.reject(new Error(DOCTOR_READ_ONLY_ERROR)),
      exists: async (path: string): Promise<boolean> => {
        const contained = await containment.resolve(path);
        return await fs.exists(contained.path);
      },
    },
  };
}

/**
 * Execute `DoctorCheckSpec` entries under a read-only `PluginCommandContext` and map each binary
 * `DoctorCheck` onto a `PluginDoctorCheck` row (`ok ? 'healthy' : 'error'`).
 */
export async function runExtraDoctorChecks(
  extraChecks: readonly DoctorCheckSpec[],
  context: PluginCommandContext,
  idPrefix: string,
): Promise<readonly PluginDoctorCheck[]> {
  const results: PluginDoctorCheck[] = [];
  for (const [index, spec] of extraChecks.entries()) {
    try {
      const check = await spec.run(context);
      results.push({
        id: `${idPrefix}:${index}:${check.name}`,
        title: check.name,
        status: check.ok ? 'healthy' : 'error',
        message: check.message,
      });
    } catch (error) {
      results.push({
        id: `${idPrefix}:${index}:${spec.name}`,
        title: spec.name,
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}
