/**
 * Unified read-only contribution health checks for `plugin doctor` over the `extraChecks` seam.
 *
 * Covers both the `app` frontend family and the `devtools` family in one implementation, reusing:
 * - the bounded `probeFrontendModule` handshake/envelope probe (5 s / 1 MiB, `cached-only`),
 * - `resolveAppFrontendPlan` and `resolveDevToolsPlan` in read-only diagnostic mode,
 * - persisted `frontend.diagnosis.json` and `devtools.diagnosis.json` documents,
 * - in-memory rendered replace-sets for read-only staleness checks,
 * - shared `createPathContainment` on every manifest, export, and generated path.
 *
 * Output is keyed strictly by host-assigned `mountId`, never by plugin name.
 *
 * @module
 */

import type { ContributionIdentity } from '@netscript/devtools-core';
import type { DoctorCheckSpec, PluginCommandContext } from '@netscript/plugin/adapter';
import type { DoctorCheck } from '@netscript/plugin/cli';
import { createPathContainment } from '../../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import {
  collectFrontendPointers,
  describeRejectedEnvelope,
  formatFrontendHandshakes,
} from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import { resolveInstalledFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { probeFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import type { LoadedPluginEnvelopes } from '../../../generate/replace-set/contracts.ts';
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
import type { ContributionDoctorCheckGroup, ContributionDoctorOptions } from './contracts.ts';
import { readContainedInstalledManifests } from './contained-manifest-reader.ts';
import { inspectGeneratedProjection, inspectStagingResidue } from './generated-output-inspector.ts';
import { emitFamilyChecks, emitGeneratedOutputChecks } from './generated-output-checks.ts';
import {
  formatContainmentCheck,
  formatHandshakeLoadFailureCheck,
  formatMissingExportCheck,
  formatPointerProblemCheck,
} from './format-taxonomy.ts';

const DEFAULT_STAGING_PARENT_DIR = '.netscript/generated/.staging';
const WORKSPACE_SUBJECT = 'contributions';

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
  const { fs, process } = options;
  const project = await createPathContainment(context.workspaceRoot, { fs });
  const appTargetDir = options.appTargetDir ?? DEFAULT_APP_FRONTEND_TARGET_DIR;
  const devtoolsTargetDir = options.devtoolsTargetDir ?? DEFAULT_DEVTOOLS_TARGET_DIR;
  const stagingParentDir = options.stagingParentDir ?? DEFAULT_STAGING_PARENT_DIR;

  const grouped = new Map<string, DoctorCheckSpec[]>();
  const addCheck = (subject: string, check: DoctorCheck): void => {
    const list = grouped.get(subject) ?? [];
    list.push(toDoctorCheckSpec(check));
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
  for (const problem of problems) {
    addCheck(
      problem.installationId,
      formatPointerProblemCheck({
        subject: problem.installationId,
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
        denoCommand: options.denoCommand,
      }));

  const loadedPlugins: LoadedPluginEnvelopes[] = [];
  const handshakesByMount = new Map<string, string>();
  const installedMountIds = new Set<string>();
  const installedInstallationIds = new Set<string>();

  for (const declared of pointers) {
    const mountId = declared.installation.mountId;
    installedMountIds.add(mountId);
    installedInstallationIds.add(declared.installationId);

    const target = await resolveModule(project.root.physicalPath, declared);
    if ('error' in target) {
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

    handshakesByMount.set(mountId, formatFrontendHandshakes(probed.handshakes));
    for (const rejected of probed.rejected) {
      addCheck(
        mountId,
        formatHandshakeLoadFailureCheck({
          mountId,
          packageName: declared.packageName,
          exportPath: declared.pointer.export,
          reason: describeRejectedEnvelope(rejected),
        }),
      );
    }

    const pluginKind = readPluginKind(probed.envelopes) ?? declared.installation.installationId;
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
      envelopes: probed.envelopes,
    });
  }

  const appResolution = await resolveSafely(
    loadedPlugins,
    (list) => resolveAppFrontendPlan(list, { ...options.appHost, resolveMode: 'diagnose' }, fs),
    addCheck,
  );
  const devtoolsResolution = await resolveSafely(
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
    handshakesByMount,
    addCheck,
  });
  emitFamilyChecks({
    family: 'devtools',
    plan: devtoolsResolution.plan,
    snapshot: devtoolsSnapshot,
    installedMountIds,
    installedInstallationIds,
    handshakesByMount,
    addCheck,
  });

  await emitGeneratedOutputChecks({
    appSnapshot,
    devtoolsSnapshot,
    stagingSnapshot,
    appPlan: appResolution.plan,
    devtoolsPlan: devtoolsResolution.plan,
    loadedPlugins,
    doctorOptions: options,
    installedMountIds,
    installedInstallationIds,
    addCheck,
  });

  const subjects = [...grouped.keys()].sort((left, right) => {
    if (left === WORKSPACE_SUBJECT && right !== WORKSPACE_SUBJECT) return 1;
    if (right === WORKSPACE_SUBJECT && left !== WORKSPACE_SUBJECT) return -1;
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
          if (!result.ok) {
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

async function resolveSafely<TPlan>(
  loadedPlugins: readonly LoadedPluginEnvelopes[],
  resolve: (plugins: readonly LoadedPluginEnvelopes[]) => Promise<TPlan>,
  addCheck: (subject: string, check: DoctorCheck) => void,
): Promise<{ readonly plan?: TPlan }> {
  try {
    return { plan: await resolve(loadedPlugins) };
  } catch (error) {
    if (!(error instanceof PathContainmentError)) throw error;
    const surviving: LoadedPluginEnvelopes[] = [];
    for (const plugin of loadedPlugins) {
      try {
        await resolve([plugin]);
        surviving.push(plugin);
      } catch (soloError) {
        if (soloError instanceof PathContainmentError) {
          addCheck(
            plugin.identity.mountId,
            formatContainmentCheck({
              subject: plugin.identity.mountId,
              target: soloError.target,
              message: soloError.message,
            }),
          );
        } else {
          surviving.push(plugin);
        }
      }
    }
    if (surviving.length < loadedPlugins.length) {
      return { plan: await resolve(surviving) };
    }
    addCheck(
      WORKSPACE_SUBJECT,
      formatContainmentCheck({
        subject: WORKSPACE_SUBJECT,
        target: error.target,
        message: error.message,
      }),
    );
    return {};
  }
}

function toDoctorCheckSpec(check: DoctorCheck): DoctorCheckSpec {
  return { name: check.name, run: () => check };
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
