/**
 * Zero-runtime-dependency `StandardSchemaV1` validator for A2UI v1.0 {@link AgentToRendererMessage}.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { AgentToRendererMessage } from './messages.ts';
import {
  type A2uiValidationIssue,
  checkAllowedKeys,
  isNonEmptyString,
  isRecord,
  parseComponentsList,
  parseFunctionCall,
  parseFunctionResponse,
  parseMetadata,
} from './schema-primitives.ts';
import { A2UI_PROTOCOL_VERSION } from './types.ts';

const CREATE_SURFACE_KEYS = new Set([
  'surfaceId',
  'catalogId',
  'sendDataModel',
  'components',
  'dataModel',
  'metadata',
]);
const UPDATE_COMPONENTS_KEYS = new Set(['surfaceId', 'components']);
const UPDATE_DATA_MODEL_KEYS = new Set(['surfaceId', 'path', 'value']);
const DELETE_SURFACE_KEYS = new Set(['surfaceId']);
const CALL_RENDERER_FN_KEYS = new Set(['surfaceId', 'functionCallId', 'callFunction']);

function validateAgentToRenderer(
  value: unknown,
): { readonly value: AgentToRendererMessage } | {
  readonly issues: readonly A2uiValidationIssue[];
} {
  if (!isRecord(value)) {
    return { issues: [{ message: 'A2UI message must be an object.' }] };
  }
  const issues: A2uiValidationIssue[] = [];
  if (value.version !== A2UI_PROTOCOL_VERSION) {
    issues.push({
      message: `A2UI message "version" must be "${A2UI_PROTOCOL_VERSION}".`,
      path: ['version'],
    });
  }
  const armKeys = Object.keys(value).filter((key) => key !== 'version');
  if (armKeys.length !== 1) {
    issues.push({ message: 'A2UI message must contain "version" and exactly one message arm.' });
    return { issues };
  }
  const arm = armKeys[0];
  const payload = arm ? value[arm] : undefined;

  if (arm === 'createSurface') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"createSurface" must be an object.',
          path: ['createSurface'],
        }],
      };
    }
    checkAllowedKeys(payload, CREATE_SURFACE_KEYS, ['createSurface'], issues);
    if (!isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"createSurface.surfaceId" must be a non-empty string.',
        path: ['createSurface', 'surfaceId'],
      });
    }
    if (payload.catalogId !== undefined && !isNonEmptyString(payload.catalogId)) {
      issues.push({
        message: '"createSurface.catalogId" must be a non-empty string.',
        path: ['createSurface', 'catalogId'],
      });
    }
    if (payload.sendDataModel !== undefined && typeof payload.sendDataModel !== 'boolean') {
      issues.push({
        message: '"createSurface.sendDataModel" must be a boolean.',
        path: ['createSurface', 'sendDataModel'],
      });
    }
    const components = payload.components !== undefined
      ? parseComponentsList(payload.components, ['createSurface', 'components'], issues)
      : undefined;
    if (payload.dataModel !== undefined && !isRecord(payload.dataModel)) {
      issues.push({
        message: '"createSurface.dataModel" must be an object.',
        path: ['createSurface', 'dataModel'],
      });
    }
    const metadata = payload.metadata !== undefined
      ? parseMetadata(payload.metadata, ['createSurface', 'metadata'], issues)
      : undefined;
    if (issues.length > 0 || !isNonEmptyString(payload.surfaceId)) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: payload.surfaceId,
          ...(isNonEmptyString(payload.catalogId) ? { catalogId: payload.catalogId } : {}),
          ...(typeof payload.sendDataModel === 'boolean'
            ? { sendDataModel: payload.sendDataModel }
            : {}),
          ...(components !== undefined ? { components } : {}),
          ...(isRecord(payload.dataModel) ? { dataModel: payload.dataModel } : {}),
          ...(metadata !== undefined ? { metadata } : {}),
        },
      },
    };
  }

  if (arm === 'updateComponents') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"updateComponents" must be an object.',
          path: ['updateComponents'],
        }],
      };
    }
    checkAllowedKeys(payload, UPDATE_COMPONENTS_KEYS, ['updateComponents'], issues);
    if (!isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"updateComponents.surfaceId" must be a non-empty string.',
        path: ['updateComponents', 'surfaceId'],
      });
    }
    const components = parseComponentsList(
      payload.components,
      ['updateComponents', 'components'],
      issues,
    );
    if (issues.length > 0 || !isNonEmptyString(payload.surfaceId) || !components) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: { surfaceId: payload.surfaceId, components },
      },
    };
  }

  if (arm === 'updateDataModel') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"updateDataModel" must be an object.',
          path: ['updateDataModel'],
        }],
      };
    }
    checkAllowedKeys(payload, UPDATE_DATA_MODEL_KEYS, ['updateDataModel'], issues);
    if (!isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"updateDataModel.surfaceId" must be a non-empty string.',
        path: ['updateDataModel', 'surfaceId'],
      });
    }
    if (payload.path !== undefined && typeof payload.path !== 'string') {
      issues.push({
        message: '"updateDataModel.path" must be a string.',
        path: ['updateDataModel', 'path'],
      });
    }
    if (!Object.prototype.hasOwnProperty.call(payload, 'value')) {
      issues.push({
        message: '"updateDataModel.value" is required (use null to delete).',
        path: ['updateDataModel', 'value'],
      });
    }
    if (issues.length > 0 || !isNonEmptyString(payload.surfaceId)) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId: payload.surfaceId,
          ...(typeof payload.path === 'string' ? { path: payload.path } : {}),
          value: payload.value,
        },
      },
    };
  }

  if (arm === 'deleteSurface') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"deleteSurface" must be an object.',
          path: ['deleteSurface'],
        }],
      };
    }
    checkAllowedKeys(payload, DELETE_SURFACE_KEYS, ['deleteSurface'], issues);
    if (!isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"deleteSurface.surfaceId" must be a non-empty string.',
        path: ['deleteSurface', 'surfaceId'],
      });
    }
    if (issues.length > 0 || !isNonEmptyString(payload.surfaceId)) return { issues };
    return {
      value: { version: A2UI_PROTOCOL_VERSION, deleteSurface: { surfaceId: payload.surfaceId } },
    };
  }

  if (arm === 'callRendererFunction') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"callRendererFunction" must be an object.',
          path: ['callRendererFunction'],
        }],
      };
    }
    checkAllowedKeys(payload, CALL_RENDERER_FN_KEYS, ['callRendererFunction'], issues);
    if (payload.surfaceId !== undefined && !isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"callRendererFunction.surfaceId" must be a non-empty string.',
        path: ['callRendererFunction', 'surfaceId'],
      });
    }
    if (!isNonEmptyString(payload.functionCallId)) {
      issues.push({
        message: '"callRendererFunction.functionCallId" must be a non-empty string.',
        path: ['callRendererFunction', 'functionCallId'],
      });
    }
    const callFn = parseFunctionCall(
      payload.callFunction,
      ['callRendererFunction', 'callFunction'],
      true,
      issues,
    );
    if (
      issues.length > 0 || !isNonEmptyString(payload.functionCallId) || !callFn ||
      !isNonEmptyString(callFn.catalogId)
    ) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        callRendererFunction: {
          ...(isNonEmptyString(payload.surfaceId) ? { surfaceId: payload.surfaceId } : {}),
          functionCallId: payload.functionCallId,
          callFunction: { ...callFn, catalogId: callFn.catalogId },
        },
      },
    };
  }

  if (arm === 'agentFunctionResponse') {
    const resp = parseFunctionResponse(payload, ['agentFunctionResponse'], issues);
    if (issues.length > 0 || !resp) return { issues };
    return { value: { version: A2UI_PROTOCOL_VERSION, agentFunctionResponse: resp } };
  }

  issues.push({ message: `Unknown agent-to-renderer message arm "${arm}".`, path: [arm ?? ''] });
  return { issues };
}

/** Standard Schema (v1) validator for {@link AgentToRendererMessage} (zero runtime deps). */
export const agentToRendererMessageSchema: StandardSchemaV1<unknown, AgentToRendererMessage> = {
  '~standard': { version: 1, vendor: 'netscript-ai-a2ui', validate: validateAgentToRenderer },
};

/**
 * Parse and validate an incoming A2UI v1.0 {@link AgentToRendererMessage}.
 *
 * @param input Untrusted candidate message payload.
 * @returns Structured `{ ok: true, value }` or `{ ok: false, issues }`.
 * @example
 * ```ts
 * import { parseAgentToRendererMessage } from '@netscript/ai/a2ui';
 *
 * parseAgentToRendererMessage({ version: '1.0', deleteSurface: { surfaceId: 's1' } }).ok; // true
 * ```
 */
export function parseAgentToRendererMessage(
  input: unknown,
):
  | { readonly ok: true; readonly value: AgentToRendererMessage }
  | { readonly ok: false; readonly issues: readonly A2uiValidationIssue[] } {
  const result = validateAgentToRenderer(input);
  return 'value' in result
    ? { ok: true, value: result.value }
    : { ok: false, issues: result.issues };
}
