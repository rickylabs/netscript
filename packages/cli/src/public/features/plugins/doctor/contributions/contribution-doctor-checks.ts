/**
 * Unified read-only contribution health checks for `plugin doctor` over the `extraChecks` seam.
 *
 * Covers both the `app` frontend family and the `devtools` family in one implementation, reusing:
 * - the bounded `probeFrontendModule` handshake/envelope probe (aligned to the generator's 15 s /
 *   2 MiB budget, `cached-only`),
 * - `resolveAppFrontendPlan` and `resolveDevToolsPlan` in read-only diagnostic mode,
 * - persisted `frontend.diagnosis.json` and `devtools.diagnosis.json` documents,
 * - in-memory rendered replace-sets for read-only staleness checks,
 * - shared `createPathContainment` on every manifest, export, and generated path,
 * - a read-only `FileSystemPort` wrapper rejecting every mutating filesystem method.
 *
 * Output is keyed strictly by host-assigned `mountId`, never by plugin name.
 *
 * @module
 */

import type { ContributionIdentity } from '@netscript/devtools-core';
import type { DoctorCheckSpec, PluginCommandContext } from '@netscript/plugin/adapter';
import type { DoctorCheck } from '@netscript/plugin/cli';
import { createPathContainment } from '../../../../../kernel/application/paths/path-containment.ts';
import {
  collectFrontendPointers,
  describeRejectedEnvelope,
  formatFrontendHandshakes,
  type InstalledInstallerManifest,
} from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import { resolveInstalledFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { probeFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import type { LoadedPluginEnvelopes } from '../../../generate/replace-set/contracts.ts';
import {
  ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
  ENVELOPE_PROBE_TIMEOUT_MS,
} from '../../../generate/replace-set/envelope-loader.ts';
import { compareCodeUnits, isPlainRecord } from '../../../generate/replace-set/replace-set-fs.ts';
import {
  APP_FRONTEND_FILENAMES,
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  resolveAppFrontendPlan,
} from '../../../generate/frontend/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  DEVTOOLS_FILENAMES,
  resolveDevToolsPlan,
} from '../../../generate/devtools/mod.ts';
import {
  CONTRIBUTION_WORKSPACE_SUBJECT,
  type ContributionDoctorCheckGroup,
  type ContributionDoctorCheckSpec,
  type ContributionDoctorOptions,
  type ContributionFamily,
} from './contracts.ts';
import { createReadOnlyFileSystemPort, resolveSafely } from './extra-checks-runner.ts';
import { readContainedInstalledManifests } from './contained-manifest-reader.ts';
import { inspectGeneratedProjection, inspectStagingResidue } from './generated-output-inspector.ts';
import {
  type AddContributionCheck,
  emitFamilyChecks,
  emitGeneratedOutputChecks,
} from './generated-output-checks.ts';
import {
  formatContainmentCheck,
  formatHandshakeLoadFailureCheck,
  formatMissingExportCheck,
  formatPointerProblemCheck,
} from './format-taxonomy.ts';

const DEFAULT_STAGING_PARENT_DIR = '.netscript/generated/.staging';

/**
 * Collect read-only `DoctorCheckSpec` groups keyed by `mountId` for every installed frontend or
 * DevTools contribution plus workspace-level generated-output / containment checks.
 *
 * Returns an empty array when no plugin declares a frontend pointer and no generated frontend or
 * DevTools projection (or staging residue) exists on disk.
 */
export async function collectContributionDoctorCheckGroups(
  context: PluginCommandContext,
  options: ContributionDoctorOptions,
): Promise<readonly ContributionDoctorCheckGroup[]> {
  const fs = createReadOnlyFileSystemPort(options.fs);
  const { process } = options;
  const project = await createPathContainment(context.workspaceRoot, { fs });
  const appTargetDir = options.appTargetDir ?? DEFAULT_APP_FRONTEND_TARGET_DIR;
  const devtoolsTargetDir = options.devtoolsTargetDir ?? DEFAULT_DEVTOOLS_TARGET_DIR;
  const stagingParentDir = options.stagingParentDir ?? DEFAULT_STAGING_PARENT_DIR;

  const grouped = new Map<string, ContributionDoctorCheckSpec[]>();
  const addCheck: AddContributionCheck = (subject, check, severity): void => {
    const list = grouped.get(subject) ?? [];
    list.push(toDoctorCheckSpec(check, severity));
    grouped.set(subject, list);
  };

  const manifestRead = options.readInstalledManifests
    ? {
      manifests: await options.readInstalledManifests(project.root.physicalPath),
      containmentViolations: [],
    }
    : await readContainedInstalledManifests(project.root.physicalPath, fs);

  for (const violation of manifestRead.containmentViolations) {
    addCheck(violation.subject, formatContainmentCheck(violation));
  }

  const { pointers, problems } = collectFrontendPointers(manifestRead.manifests);
  const installedMountIds = new Set<string>();
  const installedInstallationIds = new Set<string>();
  const mountIdsByManifestPath = collectManifestMountIds(manifestRead.manifests);
  for (const problem of problems) {
    installedInstallationIds.add(problem.installationId);
    installedMountIds.add(problem.installationId);
    const recordedMountId = mountIdsByManifestPath.get(problem.manifestPath);
    if (recordedMountId) installedMountIds.add(recordedMountId);
    addCheck(
      recordedMountId ?? problem.installationId,
      formatPointerProblemCheck({
        subject: recordedMountId ?? problem.installationId,
        kind: problem.kind,
        message: problem.message,
        issues: problem.issues,
      }),
    );
  }

  const [appSnapshot, devtoolsSnapshot, stagingSnapshot] = await Promise.all([
    inspectGeneratedProjection({
      project,
      fs,
      family: 'app',
      targetDir: appTargetDir,
      expectedFilenames: APP_FRONTEND_FILENAMES,
      diagnosisFilename: 'frontend.diagnosis.json',
      registryFilename: 'frontend.registry.ts',
    }),
    inspectGeneratedProjection({
      project,
      fs,
      family: 'devtools',
      targetDir: devtoolsTargetDir,
      expectedFilenames: DEVTOOLS_FILENAMES,
      diagnosisFilename: 'devtools.diagnosis.json',
      registryFilename: 'devtools.registry.ts',
    }),
    inspectStagingResidue(project, fs, stagingParentDir),
  ]);

  for (
    const violation of [
      ...appSnapshot.containmentViolations,
      ...devtoolsSnapshot.containmentViolations,
      ...stagingSnapshot.containmentViolations,
    ]
  ) {
    addCheck(violation.subject, formatContainmentCheck(violation));
  }

  const hasActivity = pointers.length > 0 ||
    problems.length > 0 ||
    grouped.size > 0 ||
    appSnapshot.exists ||
    devtoolsSnapshot.exists ||
    stagingSnapshot.appResidue.length > 0 ||
    stagingSnapshot.devtoolsResidue.length > 0;
  if (!hasActivity) return [];

  const resolveModule = options.resolveModule ?? resolveInstalledFrontendModule;
  const probeModule = options.probeModule ??
    ((root, target) =>
      probeFrontendModule(root, target, process, {
        resolution: 'cached-only',
        timeoutMs: ENVELOPE_PROBE_TIMEOUT_MS,
        maxOutputBytes: ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
        denoCommand: options.denoCommand,
      }));

  const loadedPlugins: LoadedPluginEnvelopes[] = [];
  const handshakesByMountFamily = new Map<string, Map<ContributionFamily, string>>();
  const mountsWithHandshakeFailure = new Set<string>();
  let hasIncompletePluginLoad = problems.length > 0 ||
    manifestRead.containmentViolations.length > 0;

  for (const declared of pointers) {
    const mountId = declared.installation.mountId;
    installedMountIds.add(mountId);
    installedInstallationIds.add(declared.installationId);

    const target = await resolveModule(project.root.physicalPath, declared);
    if ('error' in target) {
      hasIncompletePluginLoad = true;
      mountsWithHandshakeFailure.add(mountId);
      if (isContainmentReason(target.error)) {
        addCheck(
          mountId,
          formatContainmentCheck({
            subject: mountId,
            target: declared.pointer.export,
            message: target.error,
          }),
        );
      } else if (isMissingExportReason(target.error)) {
        addCheck(
          mountId,
          formatMissingExportCheck('app', {
            installationId: declared.installationId,
            mountId,
            packageName: declared.packageName,
            fullyQualifiedId: `${mountId}/frontend`,
            moduleRef: declared.pointer.export,
            message: target.error,
          }),
        );
      } else {
        addCheck(
          mountId,
          formatHandshakeLoadFailureCheck({
            mountId,
            packageName: declared.packageName,
            exportPath: declared.pointer.export,
            reason: target.error,
          }),
        );
      }
      continue;
    }

    const probed = await probeModule(project.root.physicalPath, target);
    if (probed.status === 'failed') {
      hasIncompletePluginLoad = true;
      mountsWithHandshakeFailure.add(mountId);
      addCheck(
        mountId,
        formatHandshakeLoadFailureCheck({
          mountId,
          packageName: declared.packageName,
          exportPath: declared.pointer.export,
          reason: probed.message,
        }),
      );
      continue;
    }

    const byFamily = new Map<ContributionFamily, string>();
    for (const family of ['app', 'devtools'] as const) {
      const familyHandshakes = probed.handshakes.filter((entry) => entry.family === family);
      if (familyHandshakes.length > 0) {
        byFamily.set(family, formatFrontendHandshakes(familyHandshakes));
      }
    }
    handshakesByMountFamily.set(mountId, byFamily);

    const rejectedIndices = new Set<number>();
    for (const rejected of probed.rejected) {
      rejectedIndices.add(rejected.index);
      addCheck(
        mountId,
        formatHandshakeLoadFailureCheck({
          family: rejected.family === 'devtools' ? 'devtools' : 'app',
          mountId,
          packageName: declared.packageName,
          exportPath: declared.pointer.export,
          reason: describeRejectedEnvelope(rejected),
        }),
      );
    }

    const validEnvelopes = rejectedIndices.size === 0
      ? probed.envelopes
      : probed.envelopes.filter((_, index) => !rejectedIndices.has(index));
    const pluginKind = readPluginKind(validEnvelopes) ?? declared.installation.installationId;
    const identity: ContributionIdentity = {
      packageName: declared.packageName,
      pluginKind,
      installationId: declared.installation.installationId,
      mountId,
    };
    loadedPlugins.push({
      identity,
      declared,
      entrypointSpecifier: target.specifier,
      envelopes: validEnvelopes,
    });
  }

  const appResolution = await resolveSafely(
    'app',
    loadedPlugins,
    (list) => resolveAppFrontendPlan(list, { ...options.appHost, resolveMode: 'diagnose' }, fs),
    addCheck,
  );
  const devtoolsResolution = await resolveSafely(
    'devtools',
    loadedPlugins,
    (list) => resolveDevToolsPlan(list, { ...options.devtoolsHost, resolveMode: 'diagnose' }, fs),
    addCheck,
  );

  emitFamilyChecks({
    family: 'app',
    plan: appResolution.plan,
    snapshot: appSnapshot,
    installedMountIds,
    installedInstallationIds,
    mountsWithHandshakeFailure,
    handshakesByMountFamily,
    addCheck,
  });
  emitFamilyChecks({
    family: 'devtools',
    plan: devtoolsResolution.plan,
    snapshot: devtoolsSnapshot,
    installedMountIds,
    installedInstallationIds,
    mountsWithHandshakeFailure,
    handshakesByMountFamily,
    addCheck,
  });

  await emitGeneratedOutputChecks({
    fs,
    appSnapshot,
    devtoolsSnapshot,
    stagingSnapshot,
    appPlan: appResolution.plan,
    devtoolsPlan: devtoolsResolution.plan,
    loadedPlugins,
    doctorOptions: options,
    installedMountIds,
    installedInstallationIds,
    hasIncompletePluginLoad,
    addCheck,
  });

  const subjects = [...grouped.keys()].sort((left, right) => {
    if (left === CONTRIBUTION_WORKSPACE_SUBJECT && right !== CONTRIBUTION_WORKSPACE_SUBJECT) {
      return 1;
    }
    if (right === CONTRIBUTION_WORKSPACE_SUBJECT && left !== CONTRIBUTION_WORKSPACE_SUBJECT) {
      return -1;
    }
    return compareCodeUnits(left, right);
  });
  return subjects.map((subject) => ({
    subject,
    extraChecks: grouped.get(subject) ?? [],
  }));
}

/**
 * Build a flat `DoctorCheckSpec[]` suitable for plugging directly into a plugin adapter's
 * `doctor.extraChecks` array.
 */
export function createContributionDoctorExtraChecks(
  options: ContributionDoctorOptions,
): readonly DoctorCheckSpec[] {
  return [{
    name: 'contributions:health',
    async run(context: PluginCommandContext): Promise<DoctorCheck> {
      const groups = await collectContributionDoctorCheckGroups(context, options);
      const failures: string[] = [];
      let total = 0;
      for (const group of groups) {
        for (const spec of group.extraChecks) {
          total += 1;
          const result = await spec.run(context);
          if (!result.ok && spec.severity !== 'warning') {
            failures.push(`${group.subject}/${result.name}: ${result.message ?? 'failed'}`);
          }
        }
      }
      if (failures.length > 0) {
        return {
          name: 'contributions:health',
          ok: false,
          message: failures.join(' | '),
        };
      }
      return {
        name: 'contributions:health',
        ok: true,
        message: total === 0
          ? 'No frontend or DevTools contributions declared.'
          : `${total} contribution check(s) passed.`,
      };
    },
  }];
}

function collectManifestMountIds(
  manifests: readonly InstalledInstallerManifest[],
): ReadonlyMap<string, string> {
  const byPath = new Map<string, string>();
  for (const manifest of manifests) {
    if ('parseError' in manifest || !isPlainRecord(manifest.installationRecord)) continue;
    const mountId = manifest.installationRecord.mountId;
    if (typeof mountId === 'string' && mountId.length > 0) {
      byPath.set(manifest.path, mountId);
    }
  }
  return byPath;
}

function toDoctorCheckSpec(
  check: DoctorCheck,
  severity?: 'warning',
): ContributionDoctorCheckSpec {
  return severity ? { name: check.name, severity, run: () => check } : {
    name: check.name,
    run: () => check,
  };
}

function readPluginKind(envelopes: readonly unknown[]): string | undefined {
  for (const envelope of envelopes) {
    if (isPlainRecord(envelope) && typeof envelope.pluginKind === 'string' && envelope.pluginKind) {
      return envelope.pluginKind;
    }
  }
  return undefined;
}

function isContainmentReason(message: string): boolean {
  return /outside the installed package root|escapes|symbolic link|must be a relative path|not a regular file|now resolves to/i
    .test(message);
}

function isMissingExportReason(message: string): boolean {
  return /does not export|has no deno\.json declaring its exports/i.test(message);
}
