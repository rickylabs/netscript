/**
 * Validation and subpath resolution for `a2ui-catalog` and `mcp-app-resource` `app` contributions.
 *
 * Reuses the canonical `@netscript/plugin-frontend-core` URI, `_meta.ui` CSP/permission, and
 * presence-only `RedactedSecretHandle` metadata guards so `defineFrontend`, the transactional
 * emitter, and `plugin doctor` enforce one single fail-closed contract.
 *
 * @module
 */

import {
  type A2uiCatalogContribution,
  assertNoUnredactedMetadataSecrets,
  assertValidA2uiCatalogUri,
  assertValidMcpAppResourceMeta,
  assertValidMcpAppResourceUri,
  ContributionContractError,
  type ContributionIdentity,
  isRedactedSecretHandle,
  type McpAppResourceContribution,
  snapshotRedactedSecretHandle,
} from '@netscript/plugin-frontend-core';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { LoadedPluginEnvelopes } from '../replace-set/contracts.ts';
import { compareCodeUnits, isPlainRecord } from '../replace-set/replace-set-fs.ts';
import { type AttributedContributionDiagnosis, FrontendEmissionError } from './contracts.ts';
import {
  type AppPlanAccumulator,
  recordAppLoadFailure,
  resolveRequiredSubpath,
} from './resolve-frontend-items.ts';

/** Resolve one `a2ui-catalog` or `mcp-app-resource` contribution into the accumulator. */
export async function resolveAgentUiContribution(context: {
  readonly acc: AppPlanAccumulator;
  readonly plugin: LoadedPluginEnvelopes;
  readonly identity: ContributionIdentity;
  readonly kind: 'a2ui-catalog' | 'mcp-app-resource';
  readonly fqId: string;
  readonly rawItem: unknown;
}): Promise<void> {
  if (context.kind === 'a2ui-catalog') {
    await resolveA2uiCatalog(context);
    return;
  }
  await resolveMcpAppResource(context);
}

async function resolveA2uiCatalog(context: {
  readonly acc: AppPlanAccumulator;
  readonly plugin: LoadedPluginEnvelopes;
  readonly identity: ContributionIdentity;
  readonly fqId: string;
  readonly rawItem: unknown;
}): Promise<void> {
  const { acc, plugin, identity, fqId, rawItem } = context;
  const raw = rawItem as Readonly<Record<string, unknown>>;
  let hasError = false;

  const check = (fn: () => void): void => {
    if (!runCheck(fn, acc, identity, fqId)) hasError = true;
  };

  check(() => {
    assertValidA2uiCatalogUri(raw.catalogUri, fqId);
  });
  check(() => {
    if (raw.metadata !== undefined && !isPlainRecord(raw.metadata)) {
      throw new FrontendEmissionError(
        'invalid-contribution',
        `Contribution "${fqId}" metadata must be a plain object.`,
      );
    }
  });
  check(() => {
    assertNoUnredactedMetadataSecrets(raw, fqId);
  });

  const catalogSchemaSpecifier = await resolveSubpathSafely(
    plugin,
    raw.catalogSchemaExport,
    fqId,
    acc,
    identity,
  );
  if (catalogSchemaSpecifier) acc.checkedModules.add(catalogSchemaSpecifier);

  let macroSpecifier: string | undefined;
  if (raw.macroExport !== undefined) {
    macroSpecifier = await resolveSubpathSafely(plugin, raw.macroExport, fqId, acc, identity);
    if (macroSpecifier) acc.checkedModules.add(macroSpecifier);
  }

  let rendererSpecifier: string | undefined;
  if (raw.rendererExport !== undefined) {
    rendererSpecifier = await resolveSubpathSafely(plugin, raw.rendererExport, fqId, acc, identity);
    if (rendererSpecifier) acc.checkedModules.add(rendererSpecifier);
  }

  if (
    hasError ||
    !catalogSchemaSpecifier ||
    (raw.macroExport !== undefined && !macroSpecifier) ||
    (raw.rendererExport !== undefined && !rendererSpecifier)
  ) {
    return;
  }

  const item = rawItem as A2uiCatalogContribution;
  const canonicalMetadata = item.metadata !== undefined
    ? canonicalizePortableRecord(item.metadata)
    : undefined;
  acc.a2uiCatalogs.push({
    identity,
    fullyQualifiedId: fqId,
    contribution: {
      ...item,
      ...(canonicalMetadata !== undefined ? { metadata: canonicalMetadata } : {}),
    },
    catalogSchemaSpecifier,
    ...(macroSpecifier ? { macroSpecifier } : {}),
    ...(rendererSpecifier ? { rendererSpecifier } : {}),
  });
}

async function resolveMcpAppResource(context: {
  readonly acc: AppPlanAccumulator;
  readonly plugin: LoadedPluginEnvelopes;
  readonly identity: ContributionIdentity;
  readonly fqId: string;
  readonly rawItem: unknown;
}): Promise<void> {
  const { acc, plugin, identity, fqId, rawItem } = context;
  const raw = rawItem as Readonly<Record<string, unknown>>;
  let hasError = false;

  const check = (fn: () => void): void => {
    if (!runCheck(fn, acc, identity, fqId)) hasError = true;
  };

  check(() => {
    assertValidMcpAppResourceUri(raw.resourceUri, fqId);
  });
  check(() => {
    assertValidMcpAppResourceMeta(raw._meta, fqId);
  });
  check(() => {
    if (
      raw.procedureId !== undefined &&
      (typeof raw.procedureId !== 'string' || raw.procedureId.length === 0)
    ) {
      throw new FrontendEmissionError(
        'invalid-contribution',
        `Contribution "${fqId}" procedureId must be a non-empty string.`,
      );
    }
    if (raw.owningService !== undefined) {
      if (typeof raw.owningService !== 'string' || raw.owningService.length === 0) {
        throw new FrontendEmissionError(
          'invalid-contribution',
          `Contribution "${fqId}" owningService must be a non-empty string.`,
        );
      }
      if (raw.procedureId === undefined) {
        throw new FrontendEmissionError(
          'invalid-contribution',
          `Contribution "${fqId}" owningService requires procedureId to be specified.`,
        );
      }
    }
  });
  check(() => {
    if (raw.metadata !== undefined && !isPlainRecord(raw.metadata)) {
      throw new FrontendEmissionError(
        'invalid-contribution',
        `Contribution "${fqId}" metadata must be a plain object.`,
      );
    }
  });
  check(() => {
    assertNoUnredactedMetadataSecrets(raw, fqId);
  });

  const htmlAssetSpecifier = await resolveSubpathSafely(
    plugin,
    raw.htmlAssetExport,
    fqId,
    acc,
    identity,
  );
  if (htmlAssetSpecifier) acc.checkedModules.add(htmlAssetSpecifier);

  if (hasError || !htmlAssetSpecifier) return;

  const item = rawItem as McpAppResourceContribution;
  const canonicalMeta = item._meta !== undefined
    ? canonicalizePortableRecord(item._meta as Readonly<Record<string, unknown>>)
    : undefined;
  const canonicalMetadata = item.metadata !== undefined
    ? canonicalizePortableRecord(item.metadata)
    : undefined;
  acc.mcpAppResources.push({
    identity,
    fullyQualifiedId: fqId,
    contribution: {
      ...item,
      ...(canonicalMeta !== undefined
        ? { _meta: canonicalMeta as McpAppResourceContribution['_meta'] }
        : {}),
      ...(canonicalMetadata !== undefined ? { metadata: canonicalMetadata } : {}),
    },
    htmlAssetSpecifier,
  });
}

function runCheck(
  fn: () => void,
  acc: AppPlanAccumulator,
  identity: ContributionIdentity,
  fqId: string,
): boolean {
  try {
    fn();
    return true;
  } catch (error) {
    if (error instanceof PathContainmentError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (!acc.diagnoseMode) {
      if (error instanceof FrontendEmissionError) throw error;
      if (error instanceof ContributionContractError) {
        throw new FrontendEmissionError('invalid-contribution', error.message, error);
      }
      throw new FrontendEmissionError('invalid-contribution', message, error);
    }
    recordAppLoadFailure(acc.diagnoses, identity, fqId, message);
    return false;
  }
}

async function resolveSubpathSafely(
  plugin: LoadedPluginEnvelopes,
  moduleRef: unknown,
  fqId: string,
  acc: AppPlanAccumulator,
  identity: ContributionIdentity,
): Promise<string | undefined> {
  try {
    return await resolveRequiredSubpath(plugin, moduleRef, fqId, acc);
  } catch (error) {
    if (error instanceof PathContainmentError || !acc.diagnoseMode) throw error;
    recordAppLoadFailure(
      acc.diagnoses,
      identity,
      fqId,
      error instanceof Error ? error.message : String(error),
    );
    return undefined;
  }
}

function canonicalizePortableValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (isRedactedSecretHandle(value)) return snapshotRedactedSecretHandle(value);
  if (Array.isArray(value)) return Object.freeze(value.map(canonicalizePortableValue));
  if (!isPlainRecord(value)) return value;
  return canonicalizePortableRecord(value);
}

function canonicalizePortableRecord(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort(compareCodeUnits)) {
    const child = record[key];
    if (child === undefined) continue;
    Object.defineProperty(out, key, {
      value: canonicalizePortableValue(child),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return Object.freeze(out);
}

/** Order non-zone contributions deterministically by `order`, `mountId`, `id`, and `apiMajor`. */
export function compareAppEntriesByOrderAndIdentity(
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

/** Deterministically sort attributed `app` diagnoses by mount, contribution, state, and message. */
export function sortAppDiagnoses(
  diagnoses: readonly AttributedContributionDiagnosis[],
): readonly AttributedContributionDiagnosis[] {
  return [...diagnoses].sort((left, right) =>
    compareCodeUnits(left.mountId, right.mountId) ||
    compareCodeUnits(left.fullyQualifiedId ?? '', right.fullyQualifiedId ?? '') ||
    compareCodeUnits(left.diagnosis.state, right.diagnosis.state) ||
    compareCodeUnits(
      left.diagnosis.state === 'load-failure' ? left.diagnosis.message : '',
      right.diagnosis.state === 'load-failure' ? right.diagnosis.message : '',
    )
  );
}
