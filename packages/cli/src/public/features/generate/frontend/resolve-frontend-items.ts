/**
 * Per-item validation, resolution, and sorting for `app` frontend contributions.
 *
 * @module
 */

import {
  APP_CONTRIBUTION_KINDS,
  APP_FAILURE_POLICY,
  APP_NAV_ZONE_IDS,
  APP_ZONE_IDS,
  type AppDescriptorContribution,
  type AppHostDescriptor,
  assertContributionKey,
  assertContributionOrder,
  ContributionContractError,
  type ContributionIdentity,
  failsInstall,
  fullyQualifiedContributionId,
  INSPECTOR_SECTIONS_TARGET,
  type IslandContribution,
  type NavContribution,
  type ProcedureContribution,
  resolveZoneTarget,
  type RouteContribution,
  type ZoneContribution,
} from '@netscript/plugin-frontend-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { AttributedMissingExport, LoadedPluginEnvelopes } from '../replace-set/contracts.ts';
import { isPlainRecord } from '../replace-set/replace-set-fs.ts';
import { resolvePluginSubpathSpecifier } from '../replace-set/subpath-resolver.ts';
import type { AgentUiUriClaim } from './agent-ui-policy.ts';
import {
  type AttributedContributionDiagnosis,
  FRONTEND_GATEWAY_PREFIX,
  FrontendEmissionError,
  type ResolvedAppA2uiCatalog,
  type ResolvedAppDescriptor,
  type ResolvedAppIsland,
  type ResolvedAppMcpAppResource,
  type ResolvedAppNav,
  type ResolvedAppProcedure,
  type ResolvedAppRoute,
  type ResolvedAppZoneContribution,
} from './contracts.ts';
import {
  assertNotPluginLayoutModule,
  assertRouteFilenameParamParity,
  composeUrlPaths,
  extractRouteParamNames,
  normalizeRelativeRoutePattern,
  type PluginRouteClaim,
} from './route-collisions.ts';

const APP_KIND_SET: ReadonlySet<string> = new Set(APP_CONTRIBUTION_KINDS);

/** Mutable accumulator passed through per-item app contribution resolvers. */
export interface AppPlanAccumulator {
  readonly host: AppHostDescriptor;
  readonly hostBasePath: string;
  readonly approvedProcedures: ReadonlySet<string>;
  readonly fs: FileSystemPort;
  readonly checkedModules: Set<string>;
  readonly cssSet: Set<string>;
  readonly diagnoses: AttributedContributionDiagnosis[];
  readonly missingExports: AttributedMissingExport[];
  readonly diagnoseMode: boolean;
  readonly onDiagnosis: (
    identity: ContributionIdentity,
    fullyQualifiedId: string,
    diagnosis: AttributedContributionDiagnosis['diagnosis'],
  ) => void;
  readonly routes: ResolvedAppRoute[];
  readonly routeClaims: PluginRouteClaim[];
  readonly rawZones: Map<string, ResolvedAppZoneContribution[]>;
  readonly rawDescriptors: Map<string, ResolvedAppDescriptor[]>;
  readonly rawNav: Map<string, ResolvedAppNav[]>;
  readonly islands: ResolvedAppIsland[];
  readonly procedures: ResolvedAppProcedure[];
  readonly a2uiCatalogs: ResolvedAppA2uiCatalog[];
  readonly mcpAppResources: ResolvedAppMcpAppResource[];
  readonly agentUiUriClaims: AgentUiUriClaim[];
}

/** Validate shared base fields (`kind`, `id`, `apiMajor`, `order`, `title`) of an `app` item. */
export function validateAppContributionBase(
  rawItem: unknown,
  identity: ContributionIdentity,
): {
  readonly kind: string;
  readonly id: string;
  readonly apiMajor: number;
  readonly order?: number;
} {
  if (!isPlainRecord(rawItem)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Installation "${identity.installationId}" contains a non-object contribution.`,
    );
  }
  const kind = rawItem.kind;
  if (typeof kind !== 'string' || !APP_KIND_SET.has(kind)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Installation "${identity.installationId}" declares unknown app contribution kind ${
        JSON.stringify(kind)
      }.`,
    );
  }
  const id = rawItem.id;
  const apiMajor = rawItem.apiMajor;
  const rawOrder = rawItem.order;
  try {
    assertContributionKey({ id: id as string, apiMajor: apiMajor as number });
    const subject = `${identity.mountId}/${String(id)}/v${String(apiMajor)}`;
    if (isPlainRecord(rawOrder) && typeof rawOrder.__nsNonFiniteNumber === 'string') {
      throw new ContributionContractError(
        'order-out-of-range',
        `${subject} declares non-finite order ${rawOrder.__nsNonFiniteNumber}; order must be an integer in [-100, 100]`,
        subject,
      );
    }
    assertContributionOrder(rawOrder as number | undefined, subject);
  } catch (error) {
    if (error instanceof ContributionContractError) {
      throw new FrontendEmissionError('invalid-contribution', error.message, error);
    }
    throw error;
  }
  if (typeof rawItem.title !== 'string' || rawItem.title.length === 0) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${identity.mountId}/${String(id)}/v${
        String(apiMajor)
      }" needs a non-empty title.`,
    );
  }
  return {
    kind,
    id: id as string,
    apiMajor: apiMajor as number,
    order: rawOrder as number | undefined,
  };
}

/** Resolve one non-nav `app` contribution item into the accumulator. */
export async function resolveNonNavContribution(
  context: {
    readonly acc: AppPlanAccumulator;
    readonly plugin: LoadedPluginEnvelopes;
    readonly identity: ContributionIdentity;
    readonly pluginBase: string;
    readonly composedBase: string;
    readonly declaredRoutes: Map<string, ResolvedAppRoute>;
    readonly kind: string;
    readonly fqId: string;
    readonly rawItem: unknown;
  },
): Promise<void> {
  const { acc, plugin, identity, pluginBase, composedBase, declaredRoutes, kind, fqId, rawItem } =
    context;
  if (kind === 'route') {
    const item = rawItem as RouteContribution;
    const relativeRoute = normalizeRelativeRoutePattern(item.routePattern, fqId);
    assertNotPluginLayoutModule(item.loaderExport, fqId);
    assertRouteFilenameParamParity(relativeRoute, item.loaderExport, fqId);
    const loaderSpecifier = await resolveRequiredSubpath(plugin, item.loaderExport, fqId, acc);
    if (loaderSpecifier) acc.checkedModules.add(loaderSpecifier);
    let viewSpecifier: string | undefined;
    if (item.viewExport !== undefined) {
      assertNotPluginLayoutModule(item.viewExport, fqId);
      assertRouteFilenameParamParity(relativeRoute, item.viewExport, fqId);
      viewSpecifier = await resolveRequiredSubpath(plugin, item.viewExport, fqId, acc);
      if (viewSpecifier) acc.checkedModules.add(viewSpecifier);
    }
    const cssSpecifiers = await collectCss(plugin, item.cssExports, fqId, acc);
    if (!loaderSpecifier) return;
    const relativePattern = composeUrlPaths(pluginBase, relativeRoute);
    const fullPath = composeUrlPaths(composedBase, relativeRoute);
    const resolved: ResolvedAppRoute = {
      identity,
      fullyQualifiedId: fqId,
      contribution: { ...item, routePattern: relativeRoute },
      resolvedBase: pluginBase,
      composedBase,
      relativePattern,
      fullPath,
      params: extractRouteParamNames(fullPath),
      loaderSpecifier,
      ...(viewSpecifier ? { viewSpecifier } : {}),
      cssSpecifiers,
    };
    acc.routes.push(resolved);
    declaredRoutes.set(item.id, resolved);
    acc.routeClaims.push({
      installationId: identity.installationId,
      mountId: identity.mountId,
      routeId: item.id,
      routePattern: relativeRoute,
      relativePattern,
      fullPath,
    });
    return;
  }

  if (kind === 'zone') {
    const item = rawItem as ZoneContribution;
    const target = resolveZoneTarget(item.zone, {
      vocabulary: APP_ZONE_IDS,
      zones: acc.host.zones,
    });
    if (target.outcome === 'diagnosed') {
      acc.onDiagnosis(identity, fqId, target.diagnosis);
      return;
    }
    const viewSpecifier = await resolveRequiredSubpath(plugin, item.viewExport, fqId, acc);
    if (viewSpecifier) acc.checkedModules.add(viewSpecifier);
    const loaderSpecifier = item.loaderExport !== undefined
      ? await resolveRequiredSubpath(plugin, item.loaderExport, fqId, acc)
      : undefined;
    if (loaderSpecifier) acc.checkedModules.add(loaderSpecifier);
    const cssSpecifiers = await collectCss(plugin, item.cssExports, fqId, acc);
    if (!viewSpecifier) return;
    const bucket = acc.rawZones.get(target.zone.id) ?? [];
    bucket.push({
      identity,
      id: item.id,
      apiMajor: item.apiMajor,
      fullyQualifiedId: fqId,
      order: item.order,
      contribution: item,
      ...(loaderSpecifier ? { loaderSpecifier } : {}),
      viewSpecifier,
      cssSpecifiers,
    });
    acc.rawZones.set(target.zone.id, bucket);
    return;
  }

  if (kind === 'descriptor') {
    const item = rawItem as AppDescriptorContribution;
    const target = resolveZoneTarget(item.zone, {
      vocabulary: [...APP_ZONE_IDS, INSPECTOR_SECTIONS_TARGET],
      zones: acc.host.zones,
    });
    if (target.outcome === 'diagnosed') {
      acc.onDiagnosis(identity, fqId, target.diagnosis);
      return;
    }
    const bucket = acc.rawDescriptors.get(target.zone.id) ?? [];
    bucket.push({
      identity,
      id: item.id,
      apiMajor: item.apiMajor,
      fullyQualifiedId: fqId,
      order: item.order,
      contribution: item,
    });
    acc.rawDescriptors.set(target.zone.id, bucket);
    return;
  }

  if (kind === 'island') {
    const item = rawItem as IslandContribution;
    const moduleSpecifier = await resolveRequiredSubpath(plugin, item.moduleSpec, fqId, acc);
    if (moduleSpecifier) acc.checkedModules.add(moduleSpecifier);
    const cssSpecifiers = await collectCss(plugin, item.cssExports, fqId, acc);
    if (!moduleSpecifier) return;
    acc.islands.push({
      identity,
      fullyQualifiedId: fqId,
      contribution: item,
      moduleSpecifier,
      cssSpecifiers,
    });
    return;
  }

  if (kind === 'procedure') {
    const item = rawItem as ProcedureContribution;
    if (
      typeof item.procedureId !== 'string' || item.procedureId.length === 0 ||
      typeof item.owningService !== 'string' || item.owningService.length === 0
    ) {
      throw new FrontendEmissionError(
        'invalid-contribution',
        `Procedure "${fqId}" requires non-empty procedureId and owningService.`,
      );
    }
    const grantKey = `${identity.mountId}/${item.procedureId}`;
    acc.procedures.push({
      identity,
      fullyQualifiedId: fqId,
      contribution: item,
      gatewayPath: composeUrlPaths(
        acc.hostBasePath,
        `${FRONTEND_GATEWAY_PREFIX}/${identity.mountId}/${item.procedureId}`,
      ),
      granted: acc.approvedProcedures.has(grantKey),
    });
  }
}

/** Resolve pending `nav` items once all routes for the installation are known. */
export function resolveNavContributions(
  pendingNav: readonly { readonly identity: ContributionIdentity; readonly raw: NavContribution }[],
  declaredRoutes: ReadonlyMap<string, ResolvedAppRoute>,
  acc: AppPlanAccumulator,
): void {
  for (const entry of pendingNav) {
    const fqId = fullyQualifiedContributionId(entry.identity, entry.raw);
    const target = resolveZoneTarget(entry.raw.zone, {
      vocabulary: APP_NAV_ZONE_IDS,
      zones: acc.host.zones,
    });
    if (target.outcome === 'diagnosed') {
      acc.onDiagnosis(entry.identity, fqId, target.diagnosis);
      continue;
    }
    let resolvedHref: string | undefined;
    if (entry.raw.target.kind === 'route') {
      const matchedRoute = declaredRoutes.get(entry.raw.target.routeId);
      if (!matchedRoute) {
        if (acc.diagnoseMode) {
          acc.onDiagnosis(entry.identity, fqId, {
            state: 'load-failure',
            fullyQualifiedId: fqId,
            message:
              `Nav contribution "${fqId}" references unknown routeId "${entry.raw.target.routeId}" in installation "${entry.identity.installationId}".`,
          });
          continue;
        }
        throw new FrontendEmissionError(
          'unknown-nav-route',
          `Nav contribution "${fqId}" references unknown routeId "${entry.raw.target.routeId}" in installation "${entry.identity.installationId}".`,
        );
      }
      resolvedHref = matchedRoute.fullPath;
    } else if (entry.raw.target.kind === 'href') {
      resolvedHref = composeUrlPaths(acc.hostBasePath, entry.raw.target.href);
    } else {
      resolvedHref = entry.raw.target.href;
    }
    const bucket = acc.rawNav.get(target.zone.id) ?? [];
    bucket.push({
      identity: entry.identity,
      id: entry.raw.id,
      apiMajor: entry.raw.apiMajor,
      fullyQualifiedId: fqId,
      order: entry.raw.order,
      contribution: entry.raw,
      resolvedHref,
    });
    acc.rawNav.set(target.zone.id, bucket);
  }
}

/** Append procedures declared via `envelope.requires.procedures` when not already listed. */
export function appendRequiredProcedures(
  rawRequires: unknown,
  identity: ContributionIdentity,
  acc: AppPlanAccumulator,
): void {
  const reqProcedures = isPlainRecord(rawRequires) && Array.isArray(rawRequires.procedures)
    ? rawRequires.procedures
    : [];
  for (const proc of reqProcedures) {
    if (typeof proc !== 'string' || proc.length === 0) continue;
    const exists = acc.procedures.some((existing) =>
      existing.identity.mountId === identity.mountId &&
      existing.contribution.procedureId === proc
    );
    if (exists) continue;
    const grantKey = `${identity.mountId}/${proc}`;
    acc.procedures.push({
      identity,
      fullyQualifiedId: `${identity.mountId}/requires-${proc.toLowerCase()}/v1`,
      contribution: {
        kind: 'procedure',
        id: `requires-${proc.toLowerCase()}`,
        apiMajor: 1,
        title: proc,
        procedureId: proc,
        owningService: identity.pluginKind,
      },
      gatewayPath: composeUrlPaths(
        acc.hostBasePath,
        `${FRONTEND_GATEWAY_PREFIX}/${identity.mountId}/${proc}`,
      ),
      granted: acc.approvedProcedures.has(grantKey),
    });
  }
}

/** Resolve one required module subpath through the plugin's export map and containment root. */
export async function resolveRequiredSubpath(
  plugin: LoadedPluginEnvelopes,
  moduleRef: unknown,
  subject: string,
  acc: Pick<AppPlanAccumulator, 'fs' | 'diagnoseMode' | 'missingExports'>,
): Promise<string | undefined> {
  if (typeof moduleRef !== 'string' || moduleRef.length === 0) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${subject}" requires a non-empty module reference.`,
    );
  }
  const resolved = await resolvePluginSubpathSpecifier(plugin.declared, moduleRef, acc.fs);
  if (!resolved.ok) {
    if (acc.diagnoseMode) {
      acc.missingExports.push({
        installationId: plugin.identity.installationId,
        mountId: plugin.identity.mountId,
        packageName: plugin.identity.packageName,
        fullyQualifiedId: subject,
        moduleRef,
        message: resolved.message,
      });
      return undefined;
    }
    throw new FrontendEmissionError(
      'missing-export',
      `Contribution "${subject}": ${resolved.message}`,
    );
  }
  return resolved.specifier;
}

async function collectCss(
  plugin: LoadedPluginEnvelopes,
  cssExports: readonly string[] | undefined,
  subject: string,
  acc: AppPlanAccumulator,
): Promise<readonly string[]> {
  if (!cssExports || cssExports.length === 0) return [];
  const specifiers: string[] = [];
  for (const ref of cssExports) {
    const resolved = await resolveRequiredSubpath(plugin, ref, subject, acc);
    if (!resolved) continue;
    specifiers.push(resolved);
    acc.cssSet.add(resolved);
    acc.checkedModules.add(resolved);
  }
  return specifiers;
}

/** Record an `app` diagnosis and enforce `APP_FAILURE_POLICY` when emitting. */
export function handleAppDiagnosis(
  diagnoses: AttributedContributionDiagnosis[],
  identity: ContributionIdentity,
  fullyQualifiedId: string,
  diagnosis: AttributedContributionDiagnosis['diagnosis'],
  diagnoseMode: boolean,
): void {
  diagnoses.push({
    installationId: identity.installationId,
    mountId: identity.mountId,
    packageName: identity.packageName,
    fullyQualifiedId,
    diagnosis,
  });
  if (!diagnoseMode && failsInstall(APP_FAILURE_POLICY, diagnosis.state)) {
    throw new FrontendEmissionError(
      'diagnosis-blocked',
      `Contribution "${fullyQualifiedId}" failed zone resolution with state "${diagnosis.state}".`,
    );
  }
}

/** Append an attributed `load-failure` diagnosis in read-only diagnostic mode. */
export function recordAppLoadFailure(
  diagnoses: AttributedContributionDiagnosis[],
  identity: ContributionIdentity,
  fullyQualifiedId: string | undefined,
  message: string,
): void {
  diagnoses.push({
    installationId: identity.installationId,
    mountId: identity.mountId,
    packageName: identity.packageName,
    ...(fullyQualifiedId ? { fullyQualifiedId } : {}),
    diagnosis: {
      state: 'load-failure',
      ...(fullyQualifiedId ? { fullyQualifiedId } : {}),
      message,
    },
  });
}
