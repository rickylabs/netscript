/**
 * Resolve, validate, and deterministically order DevTools contributions.
 *
 * Uses `@netscript/devtools-core` (`DEVTOOLS_FAMILY`, `DEVTOOLS_ZONE_IDS`, `routeEnvelope`,
 * `findIdentityCollisions`, `assertContributionOrder`, `resolveZoneTarget`,
 * `planZoneContributions`) directly so ordering, anchors, capacity, and out-of-range `order`
 * rejection (L6) have one single source of truth.
 *
 * @module
 */

import {
  assertHostFamilyWindows,
  assertHostZoneWindows,
  ContributionContractError,
  type ContributionIdentity,
  DEFAULT_LIMIT_PER_PLUGIN,
  DEVTOOLS_FAMILY,
  DEVTOOLS_ZONE_IDS,
  type DevToolsHostDescriptor,
  findIdentityCollisions,
  fullyQualifiedContributionId,
  type IdentityClaim,
  isContributionId,
  planZoneContributions,
  resolveZoneTarget,
  routeEnvelope,
} from '@netscript/devtools-core';
import { APP_FAMILY } from '@netscript/plugin-frontend-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { LoadedPluginEnvelopes } from '../replace-set/contracts.ts';
import {
  type AttributedDevToolsDiagnosis,
  DevToolsEmissionError,
  type DevToolsEmitterHostConfig,
  type ResolvedDevToolsItem,
  type ResolvedDevToolsPlan,
  type ResolvedDevToolsProcedure,
} from './contracts.ts';
import {
  assertDevToolsOrder,
  buildForcedDevToolsRoute,
  compareCodeUnits,
  formatDevToolsCollision,
  isPlainRecord,
  normalizeDevToolsBase,
  parseDevToolsBase,
  parseDevToolsProcedure,
  readOptionalString,
  readStringList,
  resolveDevToolsSubpath,
} from './parse-devtools.ts';

/** Build a validated `DevToolsHostDescriptor` from optional overrides. */
export function buildDevToolsHostDescriptor(
  config: DevToolsEmitterHostConfig = {},
): DevToolsHostDescriptor {
  const descriptor: DevToolsHostDescriptor = {
    host: 'devtools',
    families: config.descriptor?.families ?? [DEVTOOLS_FAMILY],
    zones: config.descriptor?.zones ?? DEVTOOLS_ZONE_IDS.map((id) => ({ id })),
    navGroups: config.descriptor?.navGroups ?? ['primitives', 'plugins'],
    reservedPaths: config.descriptor?.reservedPaths ?? ['/_fresh', '/_devtools/api'],
    limitPerPlugin: config.descriptor?.limitPerPlugin ?? DEFAULT_LIMIT_PER_PLUGIN,
  };
  assertHostFamilyWindows(descriptor.families);
  assertHostZoneWindows(descriptor.zones);
  return descriptor;
}

/** Validate, diagnose, and deterministically order all DevTools contributions. */
export async function resolveDevToolsPlan(
  plugins: readonly LoadedPluginEnvelopes[],
  hostConfig: DevToolsEmitterHostConfig,
  fs: FileSystemPort,
  extras?: {
    readonly diagnoses?: readonly AttributedDevToolsDiagnosis[];
    readonly warnings?: readonly string[];
  },
): Promise<ResolvedDevToolsPlan> {
  const host = buildDevToolsHostDescriptor(hostConfig);
  const devtoolsBase = normalizeDevToolsBase(hostConfig.devtoolsBase);
  const sortedPlugins = [...plugins].sort((left, right) =>
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.identity.installationId, right.identity.installationId)
  );

  const identityClaims: IdentityClaim[] = [];
  const identitiesByMount = new Map<string, ContributionIdentity>();
  const diagnoses: AttributedDevToolsDiagnosis[] = [];
  const warnings: string[] = [];
  const rawByZone = new Map<string, ResolvedDevToolsItem[]>();
  const procedures: ResolvedDevToolsProcedure[] = [];
  const islandSet = new Set<string>();
  const cssSet = new Set<string>();
  const checkedModules = new Set<string>();

  for (const plugin of sortedPlugins) {
    for (const [index, rawEnvelope] of plugin.envelopes.entries()) {
      if (!isPlainRecord(rawEnvelope)) {
        throw new DevToolsEmissionError(
          'invalid-envelope',
          `Installation "${plugin.identity.installationId}" envelope ${index} must be an object.`,
          undefined,
          { installationIds: [plugin.identity.installationId] },
        );
      }
      let route: ReturnType<typeof routeEnvelope>;
      try {
        route = routeEnvelope(
          { served: host.families, siblings: [APP_FAMILY] },
          rawEnvelope.contract,
        );
      } catch (error) {
        if (error instanceof ContributionContractError) {
          throw new DevToolsEmissionError(
            'invalid-envelope',
            `Installation "${plugin.identity.installationId}" envelope ${index} has invalid contract: ${error.message}`,
            error,
            { installationIds: [plugin.identity.installationId] },
          );
        }
        throw error;
      }
      if (route.outcome === 'foreign-family') continue;
      if (route.outcome === 'window-mismatch') {
        diagnoses.push({
          installationId: plugin.identity.installationId,
          mountId: plugin.identity.mountId,
          packageName: plugin.identity.packageName,
          diagnosis: route.diagnosis,
        });
        continue;
      }

      const pluginKind = rawEnvelope.pluginKind;
      if (!isContributionId(pluginKind)) {
        throw new DevToolsEmissionError(
          'invalid-envelope',
          `Installation "${plugin.identity.installationId}" declares invalid pluginKind ${
            JSON.stringify(pluginKind)
          }.`,
          undefined,
          { installationIds: [plugin.identity.installationId] },
        );
      }
      const identity: ContributionIdentity = { ...plugin.identity, pluginKind };
      identitiesByMount.set(identity.mountId, identity);
      checkedModules.add(plugin.entrypointSpecifier);

      if (typeof rawEnvelope.base === 'string' && rawEnvelope.base.length > 0) {
        warnings.push(
          `DevTools installation "${identity.mountId}" declared base ${
            JSON.stringify(rawEnvelope.base)
          }; DevTools ignores envelope base and namespaces under "${devtoolsBase}/p/${identity.mountId}".`,
        );
      }

      if (!Array.isArray(rawEnvelope.contributions)) {
        throw new DevToolsEmissionError(
          'invalid-envelope',
          `Installation "${identity.installationId}" DevTools envelope ${index} contributions must be an array.`,
          undefined,
          { installationIds: [identity.installationId] },
        );
      }

      for (const rawItem of rawEnvelope.contributions) {
        const parsed = parseDevToolsBase(rawItem, identity);
        const fqId = fullyQualifiedContributionId(identity, parsed);
        assertDevToolsOrder(parsed.rawOrder, fqId, identity.installationId);
        identityClaims.push({ identity, family: DEVTOOLS_FAMILY.family, id: parsed.id });

        const target = resolveZoneTarget(parsed.zone, {
          vocabulary: DEVTOOLS_ZONE_IDS,
          zones: host.zones,
        });
        if (target.outcome === 'diagnosed') {
          diagnoses.push({
            installationId: identity.installationId,
            mountId: identity.mountId,
            packageName: identity.packageName,
            fullyQualifiedId: fqId,
            diagnosis: target.diagnosis,
          });
          continue;
        }

        const item = rawItem as Readonly<Record<string, unknown>>;
        const moduleRef = readOptionalString(item, 'module') ??
          readOptionalString(item, 'viewExport');
        const loaderRef = readOptionalString(item, 'loaderExport');
        const moduleSpecifier = moduleRef
          ? await resolveDevToolsSubpath(plugin, moduleRef, fqId, fs)
          : undefined;
        const loaderSpecifier = loaderRef
          ? await resolveDevToolsSubpath(plugin, loaderRef, fqId, fs)
          : undefined;
        if (moduleSpecifier) checkedModules.add(moduleSpecifier);
        if (loaderSpecifier) checkedModules.add(loaderSpecifier);

        const islandSpecifiers: string[] = [];
        for (
          const islandRef of readStringList(item.islands ?? (item.island ? [item.island] : []))
        ) {
          const spec = await resolveDevToolsSubpath(plugin, islandRef, fqId, fs);
          islandSpecifiers.push(spec);
          islandSet.add(spec);
          checkedModules.add(spec);
        }

        const cssSpecifiers: string[] = [];
        for (const cssRef of readStringList(item.cssExports)) {
          const spec = await resolveDevToolsSubpath(plugin, cssRef, fqId, fs);
          cssSpecifiers.push(spec);
          cssSet.add(spec);
          checkedModules.add(spec);
        }

        const routeSuffix = readOptionalString(item, 'routePath') ??
          readOptionalString(item, 'routePattern');
        const routePath = routeSuffix !== undefined
          ? buildForcedDevToolsRoute(devtoolsBase, identity.mountId, routeSuffix)
          : undefined;

        const bucket = rawByZone.get(target.zone.id) ?? [];
        bucket.push({
          identity,
          id: parsed.id,
          apiMajor: parsed.apiMajor,
          fullyQualifiedId: fqId,
          order: parsed.order,
          kind: parsed.kind,
          zone: target.zone.id,
          title: parsed.title,
          ...(parsed.description ? { description: parsed.description } : {}),
          ...(parsed.icon ? { icon: parsed.icon } : {}),
          ...(routePath ? { routePath } : {}),
          ...(moduleSpecifier ? { moduleSpecifier } : {}),
          ...(loaderSpecifier ? { loaderSpecifier } : {}),
          islandSpecifiers: islandSpecifiers.sort(compareCodeUnits),
          cssSpecifiers: cssSpecifiers.sort(compareCodeUnits),
          ...(item.link !== undefined ? { link: item.link } : {}),
        });
        rawByZone.set(target.zone.id, bucket);
      }

      if (isPlainRecord(rawEnvelope.requires) && Array.isArray(rawEnvelope.requires.procedures)) {
        for (const rawProc of rawEnvelope.requires.procedures) {
          const procedure = parseDevToolsProcedure(rawProc, identity);
          const resolvedModule = await resolveDevToolsSubpath(
            plugin,
            procedure.module,
            `${identity.mountId}/${procedure.id}`,
            fs,
          );
          checkedModules.add(resolvedModule);
          procedures.push({
            identity,
            reference: procedure,
            resolvedModuleSpecifier: resolvedModule,
          });
        }
      }
    }
  }

  const collisions = findIdentityCollisions(identityClaims);
  if (collisions.length > 0) {
    const collidingIds = new Set<string>();
    for (const collision of collisions) {
      if (collision.kind === 'duplicate-mount-id') {
        for (const id of collision.installationIds) collidingIds.add(id);
      } else {
        collidingIds.add(collision.installationId);
      }
    }
    throw new DevToolsEmissionError(
      'identity-collision',
      `DevTools identity collision(s): ${collisions.map(formatDevToolsCollision).join('; ')}.`,
      undefined,
      { installationIds: [...collidingIds].sort(compareCodeUnits) },
    );
  }

  const limitPerPlugin = host.limitPerPlugin ?? DEFAULT_LIMIT_PER_PLUGIN;
  const orderedContributions: ResolvedDevToolsItem[] = [];
  for (const zone of [...host.zones].sort((a, b) => compareCodeUnits(a.id, b.id))) {
    const items = rawByZone.get(zone.id) ?? [];
    if (items.length === 0) {
      for (const anchor of zone.anchors ?? []) {
        warnings.push(`Zone "${zone.id}" anchor "${anchor}" matched no installed contribution.`);
      }
      continue;
    }
    const plan = planZoneContributions(zone, items, { limitPerPlugin });
    orderedContributions.push(...plan.winners);
    const byFq = new Map(items.map((item) => [item.fullyQualifiedId, item.identity]));
    for (const rejected of plan.rejected) {
      const owner = byFq.get(rejected.fullyQualifiedId);
      diagnoses.push({
        installationId: owner?.installationId ?? '',
        mountId: owner?.mountId ?? '',
        packageName: owner?.packageName ?? '',
        fullyQualifiedId: rejected.fullyQualifiedId,
        diagnosis: rejected,
      });
    }
    for (const anchor of plan.unmatchedAnchors) {
      warnings.push(`Zone "${zone.id}" anchor "${anchor}" matched no installed contribution.`);
    }
  }

  procedures.sort((left, right) =>
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.reference.id, right.reference.id)
  );

  return {
    devtoolsBase,
    identities: [...identitiesByMount.values()].sort((left, right) =>
      compareCodeUnits(left.mountId, right.mountId)
    ),
    contributions: orderedContributions,
    procedures,
    islandSpecifiers: [...islandSet].sort(compareCodeUnits),
    cssSpecifiers: [...cssSet].sort(compareCodeUnits),
    checkedModuleSpecifiers: [...checkedModules].sort(compareCodeUnits),
    diagnoses: [...diagnoses, ...(extras?.diagnoses ?? [])].sort((left, right) =>
      compareCodeUnits(left.mountId, right.mountId) ||
      compareCodeUnits(left.installationId, right.installationId) ||
      compareCodeUnits(left.fullyQualifiedId ?? '', right.fullyQualifiedId ?? '') ||
      compareCodeUnits(left.diagnosis.state, right.diagnosis.state) ||
      compareCodeUnits(JSON.stringify(left.diagnosis), JSON.stringify(right.diagnosis))
    ),
    warnings: [...new Set([...warnings, ...(extras?.warnings ?? [])])].sort(compareCodeUnits),
  };
}
