/**
 * Resolve, validate, order, and collision-check `app` frontend contributions.
 *
 * @module
 */

import {
  APP_FAILURE_POLICY,
  APP_FAMILY,
  APP_NAV_ZONE_IDS,
  APP_ZONE_IDS,
  type AppHostDescriptor,
  assertHostFamilyWindows,
  assertHostZoneWindows,
  ContributionContractError,
  type ContributionIdentity,
  DEFAULT_LIMIT_PER_PLUGIN,
  failsInstall,
  findIdentityCollisions,
  type FrontendBudgets,
  fullyQualifiedContributionId,
  type IdentityClaim,
  INSPECTOR_SECTIONS_TARGET,
  isContributionId,
  type NavContribution,
  planZoneContributions,
  routeEnvelope,
} from '@netscript/plugin-frontend-core';
import { DEVTOOLS_FAMILY } from '@netscript/devtools-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { AttributedMissingExport, LoadedPluginEnvelopes } from '../replace-set/contracts.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import { compareCodeUnits, isPlainRecord } from '../replace-set/replace-set-fs.ts';
import {
  type AppFrontendHostConfig,
  type AttributedContributionDiagnosis,
  DEFAULT_APP_RESERVED_PATHS,
  FrontendEmissionError,
  type ResolvedAppDescriptor,
  type ResolvedAppFrontendPlan,
  type ResolvedAppNav,
  type ResolvedAppRoute,
  type ResolvedAppZoneContribution,
} from './contracts.ts';
import {
  assertNoBasePathCollisions,
  assertNoRouteCollisions,
  composeUrlPaths,
  findBasePathCollisions,
  findRouteCollisions,
  formatAppIdentityCollision,
  normalizeHostBasePath,
  normalizePluginMountBase,
  type PluginMountBaseClaim,
} from './route-collisions.ts';
import {
  appendRequiredProcedures,
  type AppPlanAccumulator,
  handleAppDiagnosis,
  recordAppLoadFailure,
  resolveNavContributions,
  resolveNonNavContribution,
  validateAppContributionBase,
} from './resolve-frontend-items.ts';

const ALL_APP_ZONE_VOCABULARY: readonly string[] = [
  ...APP_ZONE_IDS,
  ...APP_NAV_ZONE_IDS,
  INSPECTOR_SECTIONS_TARGET,
];

/** Build a complete `AppHostDescriptor` from optional overrides. */
export function buildAppHostDescriptor(config: AppFrontendHostConfig = {}): AppHostDescriptor {
  const descriptor: AppHostDescriptor = {
    host: 'app',
    families: config.descriptor?.families ?? [APP_FAMILY],
    zones: config.descriptor?.zones ?? ALL_APP_ZONE_VOCABULARY.map((id) => ({ id })),
    reservedPaths: config.descriptor?.reservedPaths ?? DEFAULT_APP_RESERVED_PATHS,
    limitPerPlugin: config.descriptor?.limitPerPlugin ?? DEFAULT_LIMIT_PER_PLUGIN,
  };
  assertHostFamilyWindows(descriptor.families);
  assertHostZoneWindows(descriptor.zones);
  return descriptor;
}

/** Validate, collision-check, and deterministically order all `app` frontend contributions. */
export async function resolveAppFrontendPlan(
  plugins: readonly LoadedPluginEnvelopes[],
  hostConfig: AppFrontendHostConfig,
  fs: FileSystemPort,
): Promise<ResolvedAppFrontendPlan> {
  const host = buildAppHostDescriptor(hostConfig);
  const hostBasePath = normalizeHostBasePath(hostConfig.basePath);
  const baseOverrides = hostConfig.basePathOverrides ?? {};
  const sortedPlugins = [...plugins].sort((left, right) =>
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.identity.installationId, right.identity.installationId)
  );

  const identityClaims: IdentityClaim[] = [];
  const identitiesByMount = new Map<string, ContributionIdentity>();
  const mountBaseClaims: PluginMountBaseClaim[] = [];
  const resolvedBases: Record<string, string> = {};
  const budgetsByMount: Record<string, FrontendBudgets> = {};
  const warnings: string[] = [];
  const routesByInstallation = new Map<string, Map<string, ResolvedAppRoute>>();

  const diagnoseMode = hostConfig.resolveMode === 'diagnose';
  const diagnoses: AttributedContributionDiagnosis[] = [];
  const missingExports: AttributedMissingExport[] = [];
  const acc: AppPlanAccumulator = {
    host,
    hostBasePath,
    approvedProcedures: hostConfig.approvedProcedures ?? new Set<string>(),
    fs,
    checkedModules: new Set<string>(),
    cssSet: new Set<string>(),
    diagnoses,
    missingExports,
    diagnoseMode,
    onDiagnosis: (identity, fullyQualifiedId, diagnosis) =>
      handleAppDiagnosis(diagnoses, identity, fullyQualifiedId, diagnosis, diagnoseMode),
    routes: [],
    routeClaims: [],
    rawZones: new Map(),
    rawDescriptors: new Map(),
    rawNav: new Map(),
    islands: [],
    procedures: [],
  };

  for (const plugin of sortedPlugins) {
    let hasAppEnvelope = false;
    let preferredBase: string | undefined;
    let lockedPluginKind: string | undefined;
    for (const [index, rawEnvelope] of plugin.envelopes.entries()) {
      if (!isPlainRecord(rawEnvelope)) {
        const message =
          `Installation "${plugin.identity.installationId}" envelope ${index} must be an object.`;
        if (diagnoseMode) {
          recordAppLoadFailure(acc.diagnoses, plugin.identity, undefined, message);
          continue;
        }
        throw new FrontendEmissionError('invalid-envelope', message);
      }
      let route: ReturnType<typeof routeEnvelope>;
      try {
        route = routeEnvelope(
          { served: host.families, siblings: [DEVTOOLS_FAMILY] },
          rawEnvelope.contract,
        );
      } catch (error) {
        if (
          error instanceof ContributionContractError &&
          isPlainRecord(rawEnvelope.contract) &&
          rawEnvelope.contract.family === DEVTOOLS_FAMILY.family
        ) {
          continue;
        }
        if (diagnoseMode && error instanceof ContributionContractError) {
          recordAppLoadFailure(acc.diagnoses, plugin.identity, undefined, error.message);
          continue;
        }
        throw error;
      }
      if (route.outcome === 'foreign-family') continue;
      if (
        route.outcome === 'window-mismatch' &&
        route.diagnosis.family === DEVTOOLS_FAMILY.family
      ) continue;
      hasAppEnvelope = true;
      if (route.outcome === 'window-mismatch') {
        acc.diagnoses.push({
          installationId: plugin.identity.installationId,
          mountId: plugin.identity.mountId,
          packageName: plugin.identity.packageName,
          diagnosis: route.diagnosis,
        });
        if (!diagnoseMode && failsInstall(APP_FAILURE_POLICY, route.diagnosis.state)) {
          throw new FrontendEmissionError(
            'diagnosis-blocked',
            `Installation "${plugin.identity.installationId}" declares ${route.diagnosis.family}/v${route.diagnosis.declaredMajor}, outside host window [${
              route.diagnosis.hostMajors.join(', ')
            }].`,
          );
        }
        continue;
      }

      const pluginKind = rawEnvelope.pluginKind;
      if (!isContributionId(pluginKind)) {
        const message =
          `Installation "${plugin.identity.installationId}" declares invalid pluginKind ${
            JSON.stringify(pluginKind)
          }.`;
        if (diagnoseMode) {
          recordAppLoadFailure(acc.diagnoses, plugin.identity, undefined, message);
          continue;
        }
        throw new FrontendEmissionError('invalid-envelope', message);
      }
      if (lockedPluginKind !== undefined && lockedPluginKind !== pluginKind) {
        const message =
          `Installation "${plugin.identity.installationId}" declares conflicting pluginKind values "${lockedPluginKind}" and "${pluginKind}".`;
        if (diagnoseMode) {
          recordAppLoadFailure(acc.diagnoses, plugin.identity, undefined, message);
          continue;
        }
        throw new FrontendEmissionError('invalid-envelope', message);
      }
      lockedPluginKind = pluginKind;
      const identity: ContributionIdentity = { ...plugin.identity, pluginKind };
      identitiesByMount.set(identity.mountId, identity);
      acc.checkedModules.add(plugin.entrypointSpecifier);

      if (typeof rawEnvelope.base === 'string') preferredBase = rawEnvelope.base;
      let pluginBase: string;
      try {
        pluginBase = normalizePluginMountBase(
          baseOverrides[identity.mountId] ?? preferredBase ?? `/plugins/${identity.mountId}`,
          identity.mountId,
        );
      } catch (error) {
        if (!diagnoseMode) throw error;
        recordAppLoadFailure(
          acc.diagnoses,
          identity,
          undefined,
          error instanceof Error ? error.message : String(error),
        );
        hasAppEnvelope = false;
        continue;
      }
      const composedBase = composeUrlPaths(hostBasePath, pluginBase);
      resolvedBases[identity.mountId] = composedBase;

      if (isPlainRecord(rawEnvelope.budgets)) {
        budgetsByMount[identity.mountId] = rawEnvelope.budgets as FrontendBudgets;
      }
      if (!Array.isArray(rawEnvelope.contributions)) {
        const message =
          `Installation "${identity.installationId}" envelope ${index} contributions must be an array.`;
        if (diagnoseMode) {
          recordAppLoadFailure(acc.diagnoses, identity, undefined, message);
          continue;
        }
        throw new FrontendEmissionError('invalid-envelope', message);
      }

      const declaredRoutes = routesByInstallation.get(identity.installationId) ?? new Map();
      routesByInstallation.set(identity.installationId, declaredRoutes);
      const pendingNav: {
        readonly identity: ContributionIdentity;
        readonly raw: NavContribution;
      }[] = [];

      for (const rawItem of rawEnvelope.contributions) {
        try {
          const base = validateAppContributionBase(rawItem, identity);
          const fqId = fullyQualifiedContributionId(identity, base);
          identityClaims.push({ identity, family: APP_FAMILY.family, id: base.id });
          if (base.kind === 'nav') {
            pendingNav.push({ identity, raw: rawItem as NavContribution });
            continue;
          }
          await resolveNonNavContribution({
            acc,
            plugin,
            identity,
            pluginBase,
            composedBase,
            declaredRoutes,
            kind: base.kind,
            fqId,
            rawItem,
          });
        } catch (error) {
          if (error instanceof PathContainmentError || !diagnoseMode) throw error;
          recordAppLoadFailure(
            acc.diagnoses,
            identity,
            undefined,
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      resolveNavContributions(pendingNav, declaredRoutes, acc);
      appendRequiredProcedures(rawEnvelope.requires, identity, acc);
    }

    if (hasAppEnvelope && resolvedBases[plugin.identity.mountId] !== undefined) {
      const mountId = plugin.identity.mountId;
      const pluginBase = normalizePluginMountBase(
        baseOverrides[mountId] ?? preferredBase ?? `/plugins/${mountId}`,
        mountId,
      );
      mountBaseClaims.push({
        installationId: plugin.identity.installationId,
        mountId,
        pluginBase,
        composedBase: composeUrlPaths(hostBasePath, pluginBase),
      });
    }
  }

  const collisions = findIdentityCollisions(identityClaims);
  if (collisions.length > 0) {
    if (!diagnoseMode) {
      throw new FrontendEmissionError(
        'identity-collision',
        `Frontend identity collision(s): ${collisions.map(formatAppIdentityCollision).join('; ')}.`,
      );
    }
    const byId = new Map(sortedPlugins.map((plugin) => [plugin.identity.installationId, plugin]));
    for (const collision of collisions) {
      const ids = collision.kind === 'duplicate-mount-id'
        ? collision.installationIds
        : [collision.installationId];
      for (const id of ids) {
        const owner = byId.get(id)?.identity;
        if (owner) {
          recordAppLoadFailure(
            acc.diagnoses,
            owner,
            undefined,
            formatAppIdentityCollision(collision),
          );
        }
      }
    }
  }

  if (!diagnoseMode) {
    assertNoBasePathCollisions(mountBaseClaims, hostBasePath, host.reservedPaths);
    assertNoRouteCollisions(acc.routeClaims, hostBasePath, host.reservedPaths);
  } else {
    const byMount = new Map(
      sortedPlugins.map((plugin) => [plugin.identity.mountId, plugin.identity]),
    );
    const collisionFindings = [
      ...findBasePathCollisions(mountBaseClaims, hostBasePath, host.reservedPaths),
      ...findRouteCollisions(acc.routeClaims, hostBasePath, host.reservedPaths),
    ];
    for (const finding of collisionFindings) {
      for (const mountId of finding.mountIds) {
        const owner = identitiesByMount.get(mountId) ?? byMount.get(mountId);
        if (owner) recordAppLoadFailure(acc.diagnoses, owner, undefined, finding.message);
      }
    }
  }

  const orderedZones: ResolvedAppZoneContribution[] = [];
  const orderedDescriptors: ResolvedAppDescriptor[] = [];
  const orderedNav: ResolvedAppNav[] = [];
  const limitPerPlugin = host.limitPerPlugin ?? DEFAULT_LIMIT_PER_PLUGIN;

  for (const zone of [...host.zones].sort((a, b) => compareCodeUnits(a.id, b.id))) {
    const zoneItems = acc.rawZones.get(zone.id) ?? [];
    if (zoneItems.length > 0) {
      const plan = planZoneContributions(zone, zoneItems, { limitPerPlugin });
      orderedZones.push(...plan.winners);
      recordZonePlanDiagnostics(
        plan.rejected,
        plan.unmatchedAnchors,
        zone.id,
        zoneItems,
        acc.diagnoses,
        warnings,
      );
    }
    const descriptorItems = acc.rawDescriptors.get(zone.id) ?? [];
    if (descriptorItems.length > 0) {
      const plan = planZoneContributions(zone, descriptorItems, { limitPerPlugin });
      orderedDescriptors.push(...plan.winners);
      recordZonePlanDiagnostics(
        plan.rejected,
        plan.unmatchedAnchors,
        zone.id,
        descriptorItems,
        acc.diagnoses,
        warnings,
      );
    }
    const navItems = acc.rawNav.get(zone.id) ?? [];
    if (navItems.length > 0) {
      const plan = planZoneContributions(zone, navItems, { limitPerPlugin });
      orderedNav.push(...plan.winners);
      recordZonePlanDiagnostics(
        plan.rejected,
        plan.unmatchedAnchors,
        zone.id,
        navItems,
        acc.diagnoses,
        warnings,
      );
    }
  }

  acc.routes.sort(compareByOrderAndIdentity);
  acc.islands.sort(compareByOrderAndIdentity);
  acc.procedures.sort((left, right) =>
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.contribution.procedureId, right.contribution.procedureId)
  );

  return {
    basePath: hostBasePath,
    identities: [...identitiesByMount.values()].sort((left, right) =>
      compareCodeUnits(left.mountId, right.mountId)
    ),
    resolvedBases: Object.fromEntries(
      Object.entries(resolvedBases).sort(([a], [b]) => compareCodeUnits(a, b)),
    ),
    routes: acc.routes,
    zones: orderedZones,
    descriptors: orderedDescriptors,
    islands: acc.islands,
    nav: orderedNav,
    procedures: acc.procedures,
    cssSpecifiers: [...acc.cssSet].sort(compareCodeUnits),
    checkedModuleSpecifiers: [...acc.checkedModules].sort(compareCodeUnits),
    diagnoses: sortAppDiagnoses(acc.diagnoses),
    missingExports: [...acc.missingExports].sort((left, right) =>
      compareCodeUnits(left.mountId, right.mountId) ||
      compareCodeUnits(left.fullyQualifiedId, right.fullyQualifiedId) ||
      compareCodeUnits(left.moduleRef, right.moduleRef)
    ),
    warnings: [...new Set(warnings)].sort(compareCodeUnits),
    budgetsByMount: Object.fromEntries(
      Object.entries(budgetsByMount).sort(([a], [b]) => compareCodeUnits(a, b)),
    ),
  };
}

function recordZonePlanDiagnostics<
  T extends { readonly fullyQualifiedId: string; readonly identity: ContributionIdentity },
>(
  rejected: readonly AttributedContributionDiagnosis['diagnosis'][],
  unmatchedAnchors: readonly string[],
  zoneId: string,
  items: readonly T[],
  diagnoses: AttributedContributionDiagnosis[],
  warnings: string[],
): void {
  const byFq = new Map(items.map((item) => [item.fullyQualifiedId, item.identity]));
  for (const diagnosis of rejected) {
    const fqId = 'fullyQualifiedId' in diagnosis ? diagnosis.fullyQualifiedId : undefined;
    const identity = fqId ? byFq.get(fqId) : undefined;
    diagnoses.push({
      installationId: identity?.installationId ?? '',
      mountId: identity?.mountId ?? '',
      packageName: identity?.packageName ?? '',
      fullyQualifiedId: fqId,
      diagnosis,
    });
  }
  for (const anchor of unmatchedAnchors) {
    warnings.push(`Zone "${zoneId}" anchor "${anchor}" matched no installed contribution.`);
  }
}

function compareByOrderAndIdentity(
  left: {
    readonly identity: ContributionIdentity;
    readonly contribution: {
      readonly id: string;
      readonly apiMajor: number;
      readonly order?: number;
    };
  },
  right: {
    readonly identity: ContributionIdentity;
    readonly contribution: {
      readonly id: string;
      readonly apiMajor: number;
      readonly order?: number;
    };
  },
): number {
  return (left.contribution.order ?? 0) - (right.contribution.order ?? 0) ||
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.contribution.id, right.contribution.id) ||
    left.contribution.apiMajor - right.contribution.apiMajor;
}

function sortAppDiagnoses(
  diagnoses: readonly AttributedContributionDiagnosis[],
): readonly AttributedContributionDiagnosis[] {
  return [...diagnoses].sort((left, right) =>
    compareCodeUnits(left.mountId, right.mountId) ||
    compareCodeUnits(left.fullyQualifiedId ?? '', right.fullyQualifiedId ?? '') ||
    compareCodeUnits(left.diagnosis.state, right.diagnosis.state)
  );
}
