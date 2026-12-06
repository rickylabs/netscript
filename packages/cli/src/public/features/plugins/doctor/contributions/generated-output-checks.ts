/**
 * Orphan and stale generated-output doctor checks for `app` and `devtools` projections.
 *
 * Compares on-disk generated trees against in-memory rendered replace-sets from the shared
 * emitters and reports orphan files, orphaned `mountId` entries, stale bytes, and staging residue
 * strictly read-only.
 *
 * @module
 */

import type { DoctorCheck } from '@netscript/plugin/cli';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import type { LoadedPluginEnvelopes } from '../../../generate/replace-set/contracts.ts';
import { compareCodeUnits } from '../../../generate/replace-set/replace-set-fs.ts';
import {
  type AttributedContributionDiagnosis,
  renderAppFrontendReplaceSet,
  type ResolvedAppFrontendPlan,
} from '../../../generate/frontend/mod.ts';
import {
  type AttributedDevToolsDiagnosis,
  pluginHasDevtoolsEnvelope,
  renderDevToolsReplaceSet,
  type ResolvedDevToolsPlan,
  resolveDevToolsPlan,
} from '../../../generate/devtools/mod.ts';
import type { ContributionDoctorOptions, ContributionFamily } from './contracts.ts';
import {
  findStaleReplaceSetFiles,
  type GeneratedProjectionSnapshot,
  type StagingResidueSnapshot,
} from './generated-output-inspector.ts';
import {
  formatContributionDiagnosis,
  formatGeneratedOutputCheck,
  formatHealthyMountCheck,
  formatMissingExportCheck,
} from './format-taxonomy.ts';

const WORKSPACE_SUBJECT = 'contributions';

/** Emit merged live + persisted diagnosis, missing-export, and healthy checks for one family. */
export function emitFamilyChecks(options: {
  readonly family: ContributionFamily;
  readonly plan?: ResolvedAppFrontendPlan | ResolvedDevToolsPlan;
  readonly snapshot: GeneratedProjectionSnapshot;
  readonly installedMountIds: ReadonlySet<string>;
  readonly installedInstallationIds: ReadonlySet<string>;
  readonly handshakesByMount: ReadonlyMap<string, string>;
  readonly addCheck: (subject: string, check: DoctorCheck) => void;
}): void {
  const {
    family,
    plan,
    snapshot,
    installedMountIds,
    installedInstallationIds,
    handshakesByMount,
    addCheck,
  } = options;

  const liveDiagnoses: readonly (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[] =
    plan?.diagnoses ?? [];
  const persistedActive = (snapshot.diagnosisDocument?.diagnoses ?? []).filter((entry) =>
    installedMountIds.has(entry.mountId) || installedInstallationIds.has(entry.installationId)
  );
  const merged = deduplicateDiagnoses([...liveDiagnoses, ...persistedActive]);
  const mountsWithDiagnosis = new Set<string>();

  for (const entry of merged) {
    const mountId = entry.mountId || entry.installationId || WORKSPACE_SUBJECT;
    mountsWithDiagnosis.add(mountId);
    addCheck(mountId, formatContributionDiagnosis(family, entry));
  }

  for (const missing of plan?.missingExports ?? []) {
    mountsWithDiagnosis.add(missing.mountId);
    addCheck(missing.mountId, formatMissingExportCheck(family, missing));
  }

  if (!plan) return;
  for (const identity of plan.identities) {
    if (mountsWithDiagnosis.has(identity.mountId)) continue;
    addCheck(
      identity.mountId,
      formatHealthyMountCheck({
        family,
        mountId: identity.mountId,
        packageName: identity.packageName,
        contributionCount: countContributionsForMount(family, plan, identity.mountId),
        handshake: handshakesByMount.get(identity.mountId) ?? `${family}@1`,
      }),
    );
  }
}

function deduplicateDiagnoses(
  entries: readonly (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[],
): readonly (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[] {
  const seen = new Set<string>();
  const unique: (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[] = [];
  for (const entry of entries) {
    const key = JSON.stringify([
      entry.mountId,
      entry.fullyQualifiedId ?? '',
      entry.diagnosis.state,
      entry.diagnosis,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  return unique.sort((left, right) =>
    compareCodeUnits(left.mountId, right.mountId) ||
    compareCodeUnits(left.fullyQualifiedId ?? '', right.fullyQualifiedId ?? '') ||
    compareCodeUnits(left.diagnosis.state, right.diagnosis.state)
  );
}

function countContributionsForMount(
  family: ContributionFamily,
  plan: ResolvedAppFrontendPlan | ResolvedDevToolsPlan,
  mountId: string,
): number {
  if (family === 'devtools' && 'contributions' in plan) {
    return plan.contributions.filter((item) => item.identity.mountId === mountId).length;
  }
  const appPlan = plan as ResolvedAppFrontendPlan;
  return appPlan.routes.filter((item) => item.identity.mountId === mountId).length +
    appPlan.zones.filter((item) => item.identity.mountId === mountId).length +
    appPlan.descriptors.filter((item) => item.identity.mountId === mountId).length +
    appPlan.islands.filter((item) => item.identity.mountId === mountId).length +
    appPlan.nav.filter((item) => item.identity.mountId === mountId).length +
    appPlan.procedures.filter((item) => item.identity.mountId === mountId).length;
}

/** Evaluate orphan/stale generated output and staging residue checks for both families. */
export async function emitGeneratedOutputChecks(options: {
  readonly appSnapshot: GeneratedProjectionSnapshot;
  readonly devtoolsSnapshot: GeneratedProjectionSnapshot;
  readonly stagingSnapshot: StagingResidueSnapshot;
  readonly appPlan?: ResolvedAppFrontendPlan;
  readonly devtoolsPlan?: ResolvedDevToolsPlan;
  readonly loadedPlugins: readonly LoadedPluginEnvelopes[];
  readonly doctorOptions: ContributionDoctorOptions;
  readonly installedMountIds: ReadonlySet<string>;
  readonly installedInstallationIds: ReadonlySet<string>;
  readonly addCheck: (subject: string, check: DoctorCheck) => void;
}): Promise<void> {
  const {
    appSnapshot,
    devtoolsSnapshot,
    stagingSnapshot,
    appPlan,
    devtoolsPlan,
    loadedPlugins,
    doctorOptions,
    installedMountIds,
    installedInstallationIds,
    addCheck,
  } = options;

  const appRendered = appPlan &&
      (appPlan.missingExports?.length ?? 0) === 0 &&
      appSnapshot.containmentViolations.length === 0
    ? renderAppFrontendReplaceSet(appPlan)
    : undefined;
  emitProjectionOutputFindings({
    family: 'app',
    snapshot: appSnapshot,
    rendered: appRendered,
    installedMountIds,
    hasExpectedContent: (appPlan?.identities.length ?? 0) > 0 &&
      (appPlan?.diagnoses.filter((d) => d.diagnosis.state !== 'known-but-unmounted').length ??
          0) === 0 &&
      (appPlan?.missingExports?.length ?? 0) === 0,
    addCheck,
  });

  // Preserve persisted advisory `load-failure` exclusions for still-installed plugins so a valid
  // advisory install does not appear as spurious registry drift.
  let devtoolsRendered = devtoolsPlan &&
      (devtoolsPlan.missingExports?.length ?? 0) === 0 &&
      devtoolsSnapshot.containmentViolations.length === 0
    ? renderDevToolsReplaceSet(devtoolsPlan)
    : undefined;
  if (devtoolsSnapshot.exists && devtoolsSnapshot.diagnosisDocument) {
    const persistedLoadFailures = devtoolsSnapshot.diagnosisDocument.diagnoses.filter((entry) =>
      entry.diagnosis.state === 'load-failure' &&
      (installedMountIds.has(entry.mountId) || installedInstallationIds.has(entry.installationId))
    );
    if (persistedLoadFailures.length > 0 && devtoolsSnapshot.containmentViolations.length === 0) {
      const excludedIds = new Set(persistedLoadFailures.map((entry) => entry.installationId));
      const remaining = loadedPlugins.filter((plugin) =>
        !excludedIds.has(plugin.identity.installationId)
      );
      try {
        const comparisonPlan = await resolveDevToolsPlan(
          remaining,
          { ...doctorOptions.devtoolsHost, resolveMode: 'diagnose' },
          doctorOptions.fs,
          {
            diagnoses: persistedLoadFailures,
            warnings: devtoolsSnapshot.diagnosisDocument.warnings,
          },
        );
        devtoolsRendered = renderDevToolsReplaceSet(comparisonPlan);
      } catch (error) {
        if (error instanceof PathContainmentError) throw error;
      }
    }
  }
  const hasDevtoolsPlugins = loadedPlugins.some(pluginHasDevtoolsEnvelope);
  emitProjectionOutputFindings({
    family: 'devtools',
    snapshot: devtoolsSnapshot,
    rendered: devtoolsRendered,
    installedMountIds,
    hasExpectedContent: hasDevtoolsPlugins && (devtoolsPlan?.missingExports?.length ?? 0) === 0,
    addCheck,
  });

  for (const residue of stagingSnapshot.appResidue) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family: 'app',
        kind: 'staging-residue',
        detail: `Stale staging residue found at ${residue} from an interrupted transaction.`,
      }),
    );
  }
  for (const residue of stagingSnapshot.devtoolsResidue) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family: 'devtools',
        kind: 'staging-residue',
        detail: `Stale staging residue found at ${residue} from an interrupted transaction.`,
      }),
    );
  }
}

function emitProjectionOutputFindings(options: {
  readonly family: ContributionFamily;
  readonly snapshot: GeneratedProjectionSnapshot;
  readonly rendered?: readonly { readonly name: string; readonly content: string }[];
  readonly installedMountIds: ReadonlySet<string>;
  readonly hasExpectedContent: boolean;
  readonly addCheck: (subject: string, check: DoctorCheck) => void;
}): void {
  const { family, snapshot, rendered, installedMountIds, hasExpectedContent, addCheck } = options;
  if (snapshot.containmentViolations.length > 0) return;

  if (!snapshot.exists) {
    if (hasExpectedContent) {
      addCheck(
        WORKSPACE_SUBJECT,
        formatGeneratedOutputCheck({
          family,
          kind: 'stale',
          detail: `Generated ${family} replace-set is missing at ${snapshot.targetDir}.`,
        }),
      );
    }
    return;
  }

  if (snapshot.invalidDiagnosisFile) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family,
        kind: 'invalid-diagnosis-file',
        detail: `Invalid persisted diagnosis file: ${snapshot.invalidDiagnosisFile}.`,
      }),
    );
  }

  if (snapshot.orphanFiles.length > 0) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family,
        kind: 'orphan',
        detail: `Orphan generated file(s) under ${snapshot.targetDir}: ${
          snapshot.orphanFiles.join(', ')
        }.`,
      }),
    );
  }

  const orphanedMounts = snapshot.recordedMountIds.filter((id) => !installedMountIds.has(id));
  if (orphanedMounts.length > 0) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family,
        kind: 'orphan',
        detail: `Orphan generated entries under ${snapshot.targetDir} for uninstalled mountId(s): ${
          orphanedMounts.join(', ')
        }.`,
      }),
    );
  }

  if (snapshot.missingFiles.length > 0) {
    addCheck(
      WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family,
        kind: 'stale',
        detail: `Incomplete generated replace-set under ${snapshot.targetDir}; missing: ${
          snapshot.missingFiles.join(', ')
        }.`,
      }),
    );
  }

  if (rendered) {
    const staleFiles = findStaleReplaceSetFiles(snapshot, rendered);
    if (staleFiles.length > 0) {
      addCheck(
        WORKSPACE_SUBJECT,
        formatGeneratedOutputCheck({
          family,
          kind: 'stale',
          detail:
            `Stale generated file(s) under ${snapshot.targetDir} do not match installed plugins: ${
              staleFiles.join(', ')
            }.`,
        }),
      );
    }
  }
}
