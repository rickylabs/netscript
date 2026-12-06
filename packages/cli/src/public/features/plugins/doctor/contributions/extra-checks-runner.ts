/**
 * Shared read-only `extraChecks` runner and contained command context for `plugin doctor`.
 *
 * Reuses the shipped `DoctorCheckSpec` contract from `@netscript/plugin/adapter` so both
 * plugin-contributed doctor checks and host contribution checks execute through one read-only
 * runner with zero parallel diagnostics framework.
 *
 * @module
 */

import type { ContributionIdentity } from '@netscript/devtools-core';
import type { DoctorCheckSpec, PluginCommandContext } from '@netscript/plugin/adapter';
import { createPathContainment } from '../../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { LoadedPluginEnvelopes } from '../../../generate/replace-set/contracts.ts';
import type {
  PluginDoctorCheck,
  PluginDoctorCheckStatus,
  PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';
import {
  CONTRIBUTION_WORKSPACE_SUBJECT,
  type ContributionDoctorCheckGroup,
  type ContributionDoctorCheckSpec,
  type ContributionFamily,
} from './contracts.ts';
import { formatContainmentCheck, formatContributionDiagnosis } from './format-taxonomy.ts';
import type { AddContributionCheck } from './generated-output-checks.ts';

/** Standard error thrown whenever a doctor check attempts a filesystem write. */
export const DOCTOR_READ_ONLY_ERROR = 'Doctor checks are read-only.';

/**
 * Wrap any `FileSystemPort` so every mutating operation rejects with `DOCTOR_READ_ONLY_ERROR`.
 *
 * Enforces L8 read-only doctor diagnostics structurally by construction across all discovery,
 * resolution, and generated-output inspection helpers.
 */
export function createReadOnlyFileSystemPort(fs: FileSystemPort): FileSystemPort {
  const rejectMutation = (): Promise<never> => Promise.reject(new Error(DOCTOR_READ_ONLY_ERROR));
  return {
    readFile: (path) => fs.readFile(path),
    writeFile: rejectMutation,
    exists: (path) => fs.exists(path),
    stat: (path) => fs.stat(path),
    createDir: rejectMutation,
    readDir: (path) => fs.readDir(path),
    remove: rejectMutation,
    copy: rejectMutation,
    walk: (dir) => fs.walk(dir),
    ...(fs.physicalPath ? { physicalPath: (path: string) => fs.physicalPath!(path) } : {}),
    ...(fs.lstat ? { lstat: (path: string) => fs.lstat!(path) } : {}),
    removeEntry: rejectMutation,
  };
}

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
  const readOnlyFs = createReadOnlyFileSystemPort(fs);
  const containment = await createPathContainment(projectRoot, { fs: readOnlyFs });
  return {
    workspaceRoot: containment.root.path,
    options: {},
    config: {},
    dryRun: true,
    fileSystem: {
      readText: async (path: string): Promise<string> => {
        const contained = await containment.resolve(path);
        return await readOnlyFs.readFile(contained.path);
      },
      writeText: (): Promise<void> => Promise.reject(new Error(DOCTOR_READ_ONLY_ERROR)),
      exists: async (path: string): Promise<boolean> => {
        const contained = await containment.resolve(path);
        return await readOnlyFs.exists(contained.path);
      },
    },
  };
}

/**
 * Execute `DoctorCheckSpec` entries under a read-only `PluginCommandContext` and map each binary
 * `DoctorCheck` onto a `PluginDoctorCheck` row (`ok ? 'healthy' : severity ?? 'error'`).
 */
export async function runExtraDoctorChecks(
  extraChecks: readonly (DoctorCheckSpec | ContributionDoctorCheckSpec)[],
  context: PluginCommandContext,
  idPrefix: string,
): Promise<readonly PluginDoctorCheck[]> {
  const results: PluginDoctorCheck[] = [];
  for (const [index, spec] of extraChecks.entries()) {
    const failStatus: PluginDoctorCheckStatus = 'severity' in spec && spec.severity === 'warning'
      ? 'warning'
      : 'error';
    try {
      const check = await spec.run(context);
      results.push({
        id: `${idPrefix}:${index}:${check.name}`,
        title: check.name,
        status: check.ok ? 'healthy' : failStatus,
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

/**
 * Execute contribution doctor check groups through the shared read-only `extraChecks` runner.
 */
export async function diagnoseContributionGroups(
  projectRoot: string,
  fs: FileSystemPort,
  resolveGroups?: (
    context: PluginCommandContext,
  ) => Promise<readonly ContributionDoctorCheckGroup[]>,
): Promise<readonly PluginDoctorReport[]> {
  if (!resolveGroups) return [];
  try {
    const context = await createReadOnlyDoctorContext(projectRoot, fs);
    const groups = await resolveGroups(context);
    const reports: PluginDoctorReport[] = [];
    for (const group of groups) {
      const checks = await runExtraDoctorChecks(
        group.extraChecks,
        context,
        `contribution:${group.subject}`,
      );
      if (checks.length > 0) {
        reports.push({
          pluginName: group.subject,
          status: aggregateContributionStatus(checks),
          checks,
        });
      }
    }
    return reports;
  } catch (error) {
    return [{
      pluginName: 'workspace',
      status: 'error',
      checks: [{
        id: 'contributions:inspection',
        title: 'Contribution diagnostics',
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      }],
    }];
  }
}

function aggregateContributionStatus(
  checks: readonly PluginDoctorCheck[],
): PluginDoctorCheckStatus {
  if (checks.some((check) => check.status === 'error')) return 'error';
  if (checks.some((check) => check.status === 'degraded')) return 'degraded';
  if (checks.some((check) => check.status === 'warning')) return 'warning';
  return 'healthy';
}

/**
 * Run one family resolver with per-plugin isolation so any single plugin failure (containment or
 * unexpected resolver throw) is attributed to its `mountId` while healthy siblings still resolve.
 */
export async function resolveSafely<TPlan>(
  family: ContributionFamily,
  loadedPlugins: readonly LoadedPluginEnvelopes[],
  resolve: (plugins: readonly LoadedPluginEnvelopes[]) => Promise<TPlan>,
  addCheck: AddContributionCheck,
): Promise<{ readonly plan?: TPlan }> {
  try {
    return { plan: await resolve(loadedPlugins) };
  } catch (error) {
    const surviving: LoadedPluginEnvelopes[] = [];
    for (const plugin of loadedPlugins) {
      try {
        await resolve([plugin]);
        surviving.push(plugin);
      } catch (soloError) {
        recordResolverFailure(family, plugin.identity, soloError, addCheck);
      }
    }
    if (surviving.length < loadedPlugins.length) {
      try {
        return { plan: await resolve(surviving) };
      } catch (remainingError) {
        recordWorkspaceResolverFailure(family, remainingError, addCheck);
        return {};
      }
    }
    recordWorkspaceResolverFailure(family, error, addCheck);
    return {};
  }
}

function recordResolverFailure(
  family: ContributionFamily,
  identity: ContributionIdentity,
  error: unknown,
  addCheck: AddContributionCheck,
): void {
  if (error instanceof PathContainmentError) {
    addCheck(
      identity.mountId,
      formatContainmentCheck({
        subject: identity.mountId,
        target: error.target,
        message: error.message,
      }),
    );
    return;
  }
  addCheck(
    identity.mountId,
    formatContributionDiagnosis(family, {
      installationId: identity.installationId,
      mountId: identity.mountId,
      packageName: identity.packageName,
      diagnosis: {
        state: 'load-failure',
        message: error instanceof Error ? error.message : String(error),
      },
    }),
  );
}

function recordWorkspaceResolverFailure(
  family: ContributionFamily,
  error: unknown,
  addCheck: AddContributionCheck,
): void {
  if (error instanceof PathContainmentError) {
    addCheck(
      CONTRIBUTION_WORKSPACE_SUBJECT,
      formatContainmentCheck({
        subject: CONTRIBUTION_WORKSPACE_SUBJECT,
        target: error.target,
        message: error.message,
      }),
    );
    return;
  }
  addCheck(
    CONTRIBUTION_WORKSPACE_SUBJECT,
    formatContributionDiagnosis(family, {
      installationId: CONTRIBUTION_WORKSPACE_SUBJECT,
      mountId: CONTRIBUTION_WORKSPACE_SUBJECT,
      packageName: CONTRIBUTION_WORKSPACE_SUBJECT,
      diagnosis: {
        state: 'load-failure',
        message: error instanceof Error ? error.message : String(error),
      },
    }),
  );
}
