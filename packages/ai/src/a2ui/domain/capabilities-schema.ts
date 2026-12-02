/**
 * Zero-runtime-dependency `StandardSchemaV1` validators for A2UI v1.0 agent and renderer
 * capability negotiation payloads (`agent_capabilities.json`, `renderer_capabilities.json`).
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import { isNonEmptyString, isRecord } from './schema-primitives.ts';
import type {
  A2uiAgentCapabilities,
  A2uiCatalogDefinition,
  A2uiRendererCapabilities,
} from './types.ts';

/** Standard Schema (v1) validator for {@link A2uiRendererCapabilities}. */
export const rendererCapabilitiesSchema: StandardSchemaV1<unknown, A2uiRendererCapabilities> = {
  '~standard': {
    version: 1,
    vendor: 'netscript-ai-a2ui',
    validate(value: unknown) {
      if (!isRecord(value) || !isRecord(value['1.0'])) {
        return {
          issues: [{
            message: 'Renderer capabilities must contain a "1.0" object.',
            path: ['1.0'],
          }],
        };
      }
      const v1 = value['1.0'];
      if (
        !Array.isArray(v1.supportedCatalogIds) || !v1.supportedCatalogIds.every(isNonEmptyString)
      ) {
        return {
          issues: [{
            message: '"1.0.supportedCatalogIds" must be non-empty strings.',
            path: ['1.0', 'supportedCatalogIds'],
          }],
        };
      }
      const inlineCatalogs: readonly A2uiCatalogDefinition[] | undefined =
        Array.isArray(v1.inlineCatalogs)
          ? v1.inlineCatalogs.filter((c): c is A2uiCatalogDefinition =>
            isRecord(c) &&
            isNonEmptyString(c.catalogId) &&
            (c.components === undefined || isRecord(c.components)) &&
            (c.functions === undefined || isRecord(c.functions))
          )
          : undefined;
      return {
        value: {
          '1.0': {
            supportedCatalogIds: [...v1.supportedCatalogIds],
            ...(inlineCatalogs !== undefined ? { inlineCatalogs } : {}),
          },
        },
      };
    },
  },
};

/** Standard Schema (v1) validator for {@link A2uiAgentCapabilities}. */
export const agentCapabilitiesSchema: StandardSchemaV1<unknown, A2uiAgentCapabilities> = {
  '~standard': {
    version: 1,
    vendor: 'netscript-ai-a2ui',
    validate(value: unknown) {
      if (!isRecord(value) || !isRecord(value['1.0'])) {
        return {
          issues: [{ message: 'Agent capabilities must contain a "1.0" object.', path: ['1.0'] }],
        };
      }
      const v1 = value['1.0'];
      if (
        v1.supportedCatalogIds !== undefined &&
        (!Array.isArray(v1.supportedCatalogIds) || !v1.supportedCatalogIds.every(isNonEmptyString))
      ) {
        return {
          issues: [{
            message: '"1.0.supportedCatalogIds" must be non-empty strings.',
            path: ['1.0', 'supportedCatalogIds'],
          }],
        };
      }
      if (v1.acceptsInlineCatalogs !== undefined && typeof v1.acceptsInlineCatalogs !== 'boolean') {
        return {
          issues: [{
            message: '"1.0.acceptsInlineCatalogs" must be a boolean.',
            path: ['1.0', 'acceptsInlineCatalogs'],
          }],
        };
      }
      return {
        value: {
          '1.0': {
            ...(Array.isArray(v1.supportedCatalogIds)
              ? { supportedCatalogIds: [...v1.supportedCatalogIds] }
              : {}),
            ...(typeof v1.acceptsInlineCatalogs === 'boolean'
              ? { acceptsInlineCatalogs: v1.acceptsInlineCatalogs }
              : {}),
          },
        },
      };
    },
  },
};

/**
 * Extract validated {@link A2uiRendererCapabilities} from transport metadata.
 *
 * @param metadata Optional metadata map carried by an incoming request/envelope.
 * @returns Validated capabilities, or `undefined` when absent or invalid (Tier 0 fallback).
 * @example
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, readRendererCapabilities } from '@netscript/ai/a2ui';
 *
 * const caps = readRendererCapabilities({
 *   a2uiRendererCapabilities: { '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] } },
 * });
 * caps?.['1.0'].supportedCatalogIds[0] === A2UI_BASIC_CATALOG_ID; // true
 * ```
 */
export function readRendererCapabilities(
  metadata: Readonly<Record<string, unknown>> | undefined,
): A2uiRendererCapabilities | undefined {
  if (!metadata) return undefined;
  const candidate = metadata.a2uiRendererCapabilities ?? metadata.a2uiClientCapabilities;
  if (candidate === undefined) return undefined;
  const res = rendererCapabilitiesSchema['~standard'].validate(candidate);
  return 'then' in res || !('value' in res) ? undefined : res.value;
}
