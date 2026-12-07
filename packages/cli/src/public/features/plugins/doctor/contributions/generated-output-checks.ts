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
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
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
import {
  CONTRIBUTION_WORKSPACE_SUBJECT,
  type ContributionDoctorOptions,
  type ContributionFamily,
} from './contracts.ts';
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

/** Add one doctor check under a subject with optional warning severity. */
export type AddContributionCheck = (
  subject: string,
  check: DoctorCheck,
  severity?: 'warning',
) => void;

/** Emit live diagnoses, persisted `load-failure` exclusions, missing exports, and healthy rows. */
export function emitFamilyChecks(options: {
  readonly family: ContributionFamily;
  readonly plan?: ResolvedAppFrontendPlan | ResolvedDevToolsPlan;
  readonly snapshot: GeneratedProjectionSnapshot;
  readonly installedMountIds: ReadonlySet<string>;
  readonly installedInstallationIds: ReadonlySet<string>;
  readonly mountsWithHandshakeFailure: ReadonlySet<string>;
  readonly handshakesByMountFamily: ReadonlyMap<string, ReadonlyMap<ContributionFamily, string>>;
  readonly addCheck: AddContributionCheck;
}): void {
  const {
    family,
    plan,
    snapshot,
    installedMountIds,
    installedInstallationIds,
    mountsWithHandshakeFailure,
    handshakesByMountFamily,
    addCheck,
  } = options;

  const liveDiagnoses: readonly (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[] =
    plan?.diagnoses ?? [];
  // Replay only persisted `load-failure` exclusions (e.g. generate-time typecheck or advisory
  // exclusions); live resolution is authoritative for zone, window, capacity, and contract states
  // so fixing a zone typo never replays stale persisted errors as current.
  const persistedLoadFailures = (snapshot.diagnosisDocument?.diagnoses ?? []).filter((entry) =>
    entry.diagnosis.state === 'load-failure' &&
    !mountsWithHandshakeFailure.has(entry.mountId) &&
    (installedMountIds.has(entry.mountId) || installedInstallationIds.has(entry.installationId))
  );
  const merged = deduplicateDiagnoses([...liveDiagnoses, ...persistedLoadFailures]);
  const mountsWithDiagnosis = new Set<string>();
  const coveredLoadFailureModules = new Set<string>();

  for (const entry of merged) {
    const mountId = entry.mountId || entry.installationId || CONTRIBUTION_WORKSPACE_SUBJECT;
    mountsWithDiagnosis.add(mountId);
    if (entry.diagnosis.state === 'load-failure' && entry.diagnosis.module) {
      coveredLoadFailureModules.add(
        `${mountId}\0${entry.fullyQualifiedId ?? ''}\0${entry.diagnosis.module}`,
      );
    }
    addCheck(mountId, formatContributionDiagnosis(family, entry));
  }

  for (const missing of plan?.missingExports ?? []) {
    const moduleKey = `${missing.mountId}\0${missing.fullyQualifiedId}\0${missing.moduleRef}`;
    if (coveredLoadFailureModules.has(moduleKey)) continue;
    mountsWithDiagnosis.add(missing.mountId);
    addCheck(missing.mountId, formatMissingExportCheck(family, missing));
  }

  if (!plan) return;
  for (const identity of plan.identities) {
    if (mountsWithDiagnosis.has(identity.mountId)) continue;
    const handshake = handshakesByMountFamily.get(identity.mountId)?.get(family) ?? `${family}@1`;
    addCheck(
      identity.mountId,
      formatHealthyMountCheck({
        family,
        mountId: identity.mountId,
        packageName: identity.packageName,
        contributionCount: countContributionsForMount(family, plan, identity.mountId),
        handshake,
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
    appPlan.procedures.filter((item) => item.identity.mountId === mountId).length +
    appPlan.a2uiCatalogs.filter((item) => item.identity.mountId === mountId).length +
    appPlan.mcpAppResources.filter((item) => item.identity.mountId === mountId).length;
}

/** Evaluate orphan/stale generated output and staging residue checks for both families. */
export async function emitGeneratedOutputChecks(options: {
  readonly fs: FileSystemPort;
  readonly appSnapshot: GeneratedProjectionSnapshot;
  readonly devtoolsSnapshot: GeneratedProjectionSnapshot;
  readonly stagingSnapshot: StagingResidueSnapshot;
  readonly appPlan?: ResolvedAppFrontendPlan;
  readonly devtoolsPlan?: ResolvedDevToolsPlan;
  readonly loadedPlugins: readonly LoadedPluginEnvelopes[];
  readonly doctorOptions: ContributionDoctorOptions;
  readonly installedMountIds: ReadonlySet<string>;
  readonly installedInstallationIds: ReadonlySet<string>;
  readonly hasIncompletePluginLoad: boolean;
  readonly addCheck: AddContributionCheck;
}): Promise<void> {
  const {
    fs,
    appSnapshot,
    devtoolsSnapshot,
    stagingSnapshot,
    appPlan,
    devtoolsPlan,
    loadedPlugins,
    doctorOptions,
    installedMountIds,
    installedInstallationIds,
    hasIncompletePluginLoad,
    addCheck,
  } = options;

  const appRendered = !hasIncompletePluginLoad &&
      appPlan &&
      (appPlan.missingExports?.length ?? 0) === 0 &&
      appSnapshot.containmentViolations.length === 0
    ? renderAppFrontendReplaceSet(appPlan)
    : undefined;
  emitProjectionOutputFindings({
    family: 'app',
    snapshot: appSnapshot,
    rendered: appRendered,
    installedMountIds,
    hasExpectedContent: !hasIncompletePluginLoad &&
      (appPlan?.identities.length ?? 0) > 0 &&
      (appPlan?.diagnoses.filter((d) => d.diagnosis.state !== 'known-but-unmounted').length ??
          0) === 0 &&
      (appPlan?.missingExports?.length ?? 0) === 0,
    addCheck,
  });

  // Preserve persisted advisory `load-failure` exclusions for still-installed plugins so a valid
  // advisory install does not appear as spurious registry drift.
  let devtoolsRendered = !hasIncompletePluginLoad &&
      devtoolsPlan &&
      (devtoolsPlan.missingExports?.length ?? 0) === 0 &&
      devtoolsSnapshot.containmentViolations.length === 0
    ? renderDevToolsReplaceSet(devtoolsPlan)
    : undefined;
  if (
    !hasIncompletePluginLoad &&
    devtoolsSnapshot.exists &&
    devtoolsSnapshot.diagnosisDocument
  ) {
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
          fs,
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
    hasExpectedContent: !hasIncompletePluginLoad &&
      hasDevtoolsPlugins &&
      (devtoolsPlan?.missingExports?.length ?? 0) === 0,
    addCheck,
  });

  for (const residue of stagingSnapshot.appResidue) {
    addCheck(
      CONTRIBUTION_WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family: 'app',
        kind: 'staging-residue',
        detail: `Stale staging residue found at ${residue} from an interrupted transaction.`,
      }),
      'warning',
    );
  }
  for (const residue of stagingSnapshot.devtoolsResidue) {
    addCheck(
      CONTRIBUTION_WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family: 'devtools',
        kind: 'staging-residue',
        detail: `Stale staging residue found at ${residue} from an interrupted transaction.`,
      }),
      'warning',
    );
  }
}

function emitProjectionOutputFindings(options: {
  readonly family: ContributionFamily;
  readonly snapshot: GeneratedProjectionSnapshot;
  readonly rendered?: readonly { readonly name: string; readonly content: string }[];
  readonly installedMountIds: ReadonlySet<string>;
  readonly hasExpectedContent: boolean;
  readonly addCheck: AddContributionCheck;
}): void {
  const { family, snapshot, rendered, installedMountIds, hasExpectedContent, addCheck } = options;
  if (snapshot.containmentViolations.length > 0) return;

  if (!snapshot.exists) {
    if (hasExpectedContent) {
      addCheck(
        CONTRIBUTION_WORKSPACE_SUBJECT,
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
      CONTRIBUTION_WORKSPACE_SUBJECT,
      formatGeneratedOutputCheck({
        family,
        kind: 'invalid-diagnosis-file',
        detail: `Invalid persisted diagnosis file: ${snapshot.invalidDiagnosisFile}.`,
      }),
    );
  }

  if (snapshot.orphanFiles.length > 0) {
    addCheck(
      CONTRIBUTION_WORKSPACE_SUBJECT,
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
      CONTRIBUTION_WORKSPACE_SUBJECT,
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
      CONTRIBUTION_WORKSPACE_SUBJECT,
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
        CONTRIBUTION_WORKSPACE_SUBJECT,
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
