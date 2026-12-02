/**
 * Shared zero-runtime-dependency validation primitives and capability schemas for A2UI v1.0.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  type A2uiAgentCapabilities,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiExtensions,
  type A2uiFunctionCall,
  type A2uiFunctionResponse,
  type A2uiRendererCapabilities,
  isValidUax31Identifier,
} from './types.ts';

/** Validation issue matching `StandardSchemaV1.Issue`. */
export interface A2uiValidationIssue {
  /** Diagnostic message. */
  readonly message: string;
  /** Optional property path segments. */
  readonly path?: readonly (string | number)[];
}

const FUNCTION_RESPONSE_KEYS = new Set(['functionCallId', 'value', 'error']);
const FUNCTION_ERROR_KEYS = new Set(['code', 'message']);
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Type guard for non-array plain object records. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Type guard for non-empty strings. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Validate that an object contains no forbidden prototype keys and only allowlisted properties. */
export function checkAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): void {
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      issues.push({ message: `Forbidden prototype key "${key}".`, path: [...basePath, key] });
    } else if (!allowed.has(key)) {
      issues.push({ message: `Unexpected property "${key}".`, path: [...basePath, key] });
    }
  }
}

/** Parse and validate a `FunctionCall` payload (`@call`, optional/required `catalogId`, `args`). */
export function parseFunctionCall(
  value: unknown,
  basePath: readonly (string | number)[],
  requireCatalogId: boolean,
  issues: A2uiValidationIssue[],
): A2uiFunctionCall | undefined {
  if (!isRecord(value)) {
    issues.push({ message: 'callFunction must be an object.', path: basePath });
    return undefined;
  }
  const fnName = value['@call'];
  if (!isNonEmptyString(fnName)) {
    issues.push({ message: '"@call" must be a non-empty string.', path: [...basePath, '@call'] });
  } else if (
    fnName.startsWith('@')
      ? !isValidUax31Identifier(fnName.slice(1))
      : !isValidUax31Identifier(fnName)
  ) {
    issues.push({
      message: `Invalid function identifier "${fnName}".`,
      path: [...basePath, '@call'],
    });
  }
  if (requireCatalogId && !isNonEmptyString(value.catalogId)) {
    issues.push({
      message: '"catalogId" is required on callRendererFunction.callFunction.',
      path: [...basePath, 'catalogId'],
    });
  } else if (value.catalogId !== undefined && !isNonEmptyString(value.catalogId)) {
    issues.push({
      message: '"catalogId" must be a non-empty string.',
      path: [...basePath, 'catalogId'],
    });
  }
  if (value.args !== undefined && !isRecord(value.args)) {
    issues.push({ message: '"args" must be an object.', path: [...basePath, 'args'] });
  }
  if (issues.length > 0 || !isNonEmptyString(fnName)) return undefined;
  return {
    '@call': fnName,
    ...(isNonEmptyString(value.catalogId) ? { catalogId: value.catalogId } : {}),
    ...(isRecord(value.args) ? { args: value.args } : {}),
  };
}

/** Parse and validate a `FunctionResponse` payload (`functionCallId` + strictly `value` XOR `error`). */
export function parseFunctionResponse(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): A2uiFunctionResponse | undefined {
  if (!isRecord(value)) {
    issues.push({ message: 'FunctionResponse must be an object.', path: basePath });
    return undefined;
  }
  checkAllowedKeys(value, FUNCTION_RESPONSE_KEYS, basePath, issues);
  if (!isNonEmptyString(value.functionCallId)) {
    issues.push({
      message: '"functionCallId" must be a non-empty string.',
      path: [...basePath, 'functionCallId'],
    });
  }
  const hasValue = Object.prototype.hasOwnProperty.call(value, 'value');
  const hasError = Object.prototype.hasOwnProperty.call(value, 'error');
  if (hasValue === hasError) {
    issues.push({
      message: 'FunctionResponse must contain exactly one of "value" or "error".',
      path: basePath,
    });
    return undefined;
  }
  if (hasError) {
    if (!isRecord(value.error)) {
      issues.push({ message: '"error" must be an object.', path: [...basePath, 'error'] });
      return undefined;
    }
    checkAllowedKeys(value.error, FUNCTION_ERROR_KEYS, [...basePath, 'error'], issues);
    if (!isNonEmptyString(value.error.code)) {
      issues.push({
        message: '"error.code" must be a non-empty string.',
        path: [...basePath, 'error', 'code'],
      });
    }
    if (!isNonEmptyString(value.error.message)) {
      issues.push({
        message: '"error.message" must be a non-empty string.',
        path: [...basePath, 'error', 'message'],
      });
    }
    if (
      issues.length > 0 || !isNonEmptyString(value.functionCallId) ||
      !isNonEmptyString(value.error.code) || !isNonEmptyString(value.error.message)
    ) return undefined;
    return {
      functionCallId: value.functionCallId,
      error: { code: value.error.code, message: value.error.message },
    };
  }
  if (issues.length > 0 || !isNonEmptyString(value.functionCallId)) return undefined;
  return { functionCallId: value.functionCallId, value: value.value };
}

/** Parse and validate a flat adjacency component list (`id`, `component`, optional `@catalogId`). */
export function parseComponentsList(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): readonly A2uiComponentNode[] | undefined {
  if (!Array.isArray(value)) {
    issues.push({ message: '"components" must be an array.', path: basePath });
    return undefined;
  }
  const nodes: A2uiComponentNode[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const itemPath = [...basePath, i];
    if (!isRecord(item)) {
      issues.push({ message: 'Component entry must be an object.', path: itemPath });
      continue;
    }
    const id = item.id;
    const comp = item.component;
    if (!isNonEmptyString(id) || !isValidUax31Identifier(id)) {
      issues.push({
        message: 'Component "id" must be a valid UAX #31 identifier.',
        path: [...itemPath, 'id'],
      });
    }
    if (!isNonEmptyString(comp) || !isValidUax31Identifier(comp)) {
      issues.push({
        message: 'Component "component" must be a valid UAX #31 identifier.',
        path: [...itemPath, 'component'],
      });
    }
    if (item['@catalogId'] !== undefined && !isNonEmptyString(item['@catalogId'])) {
      issues.push({
        message: '"@catalogId" must be a non-empty string.',
        path: [...itemPath, '@catalogId'],
      });
    }
    for (const key of Object.keys(item)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        issues.push({ message: `Forbidden prototype key "${key}".`, path: [...itemPath, key] });
      }
    }
    if (isNonEmptyString(id) && isNonEmptyString(comp)) {
      nodes.push({ ...item, id, component: comp });
    }
  }
  return issues.length === 0 ? nodes : undefined;
}

/** Parse and validate an optional surface/action `metadata` envelope. */
export function parseMetadata(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): { readonly extensions?: A2uiExtensions } | undefined {
  if (!isRecord(value)) {
    issues.push({ message: '"metadata" must be an object.', path: basePath });
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (key !== 'extensions') {
      issues.push({ message: `Unexpected metadata key "${key}".`, path: [...basePath, key] });
    }
  }
  if (value.extensions !== undefined && !isRecord(value.extensions)) {
    issues.push({
      message: '"metadata.extensions" must be an object.',
      path: [...basePath, 'extensions'],
    });
    return undefined;
  }
  return value.extensions !== undefined ? { extensions: value.extensions } : {};
}

/** Standard Schema (v1) validator for {@link A2uiRendererCapabilities} (`renderer_capabilities.json`). */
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
            message: '"1.0.supportedCatalogIds" must be an array of non-empty strings.',
            path: ['1.0', 'supportedCatalogIds'],
          }],
        };
      }
      const inlineCatalogs: readonly A2uiCatalogDefinition[] | undefined =
        Array.isArray(v1.inlineCatalogs)
          ? v1.inlineCatalogs.filter((c): c is A2uiCatalogDefinition =>
            isRecord(c) && isNonEmptyString(c.catalogId) && isRecord(c.components)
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

/** Standard Schema (v1) validator for {@link A2uiAgentCapabilities} (`agent_capabilities.json`). */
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
            message: '"1.0.supportedCatalogIds" must be an array of non-empty strings.',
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
  if ('then' in res) return undefined;
  return 'value' in res ? res.value : undefined;
}
