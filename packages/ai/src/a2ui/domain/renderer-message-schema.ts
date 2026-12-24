/**
 * Zero-runtime-dependency `StandardSchemaV1` validator for A2UI v1.0 {@link RendererToAgentMessage}.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { A2uiStructuredErrorPayload, RendererToAgentMessage } from './messages.ts';
import { isMessageTooDeep, isNonEmptyString, isRecord } from './schema/guards.ts';
import {
  type A2uiValidationIssue,
  checkAllowedKeys,
  parseFunctionCall,
  parseFunctionResponse,
  parseMetadata,
} from './schema/primitives.ts';
import { A2UI_PROTOCOL_VERSION } from './types.ts';

const CALL_AGENT_FN_KEYS = new Set(['surfaceId', 'functionCallId', 'callFunction']);
const STRUCTURED_ERROR_KEYS = new Set(['code', 'surfaceId', 'path', 'message']);
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

function isStructuredErrorCode(
  code: string,
): code is A2uiStructuredErrorPayload['code'] {
  return code === 'VALIDATION_FAILED' || code === 'UNALLOWED_PARENT' || code === 'UNALLOWED_CHILD';
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATETIME_RE.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as number[];
  if (
    month! < 1 || month! > 12 || day! < 1 || day! > 31 || hour! > 23 || minute! > 59 || second! > 59
  ) return false;
  if (match[8] !== undefined && (Number(match[8]) > 23 || Number(match[9]) > 59)) return false;
  const probe = new Date(0);
  probe.setUTCFullYear(year!, month! - 1, day!);
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month! - 1 &&
    probe.getUTCDate() === day && !Number.isNaN(Date.parse(value));
}

function validateRendererToAgent(
  value: unknown,
): { readonly value: RendererToAgentMessage } | {
  readonly issues: readonly A2uiValidationIssue[];
} {
  if (!isRecord(value)) {
    return { issues: [{ message: 'A2UI renderer message must be an object.' }] };
  }
  if (isMessageTooDeep(value)) {
    return { issues: [{ message: 'A2UI renderer message is nested too deeply.' }] };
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
    issues.push({ message: 'A2UI renderer message must contain "version" and exactly one arm.' });
    return { issues };
  }
  const arm = armKeys[0];
  const payload = arm ? value[arm] : undefined;

  if (arm === 'action') {
    if (!isRecord(payload)) {
      return { issues: [...issues, { message: '"action" must be an object.', path: ['action'] }] };
    }
    for (const req of ['name', 'surfaceId', 'sourceComponentId'] as const) {
      if (!isNonEmptyString(payload[req])) {
        issues.push({
          message: `"action.${req}" must be a non-empty string.`,
          path: ['action', req],
        });
      }
    }
    if (!isValidIsoTimestamp(payload.timestamp)) {
      issues.push({
        message: '"action.timestamp" must be a valid ISO 8601 date-time string.',
        path: ['action', 'timestamp'],
      });
    }
    if (payload.userMessage !== undefined && typeof payload.userMessage !== 'string') {
      issues.push({
        message: '"action.userMessage" must be a string.',
        path: ['action', 'userMessage'],
      });
    }
    if (!isRecord(payload.context)) {
      issues.push({ message: '"action.context" must be an object.', path: ['action', 'context'] });
    }
    const metadata = payload.metadata !== undefined
      ? parseMetadata(payload.metadata, ['action', 'metadata'], issues)
      : undefined;
    if (
      issues.length > 0 || !isNonEmptyString(payload.name) ||
      !isNonEmptyString(payload.surfaceId) ||
      !isNonEmptyString(payload.sourceComponentId) || !isValidIsoTimestamp(payload.timestamp) ||
      !isRecord(payload.context)
    ) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        action: {
          name: payload.name,
          surfaceId: payload.surfaceId,
          sourceComponentId: payload.sourceComponentId,
          timestamp: payload.timestamp,
          context: payload.context,
          ...(typeof payload.userMessage === 'string' ? { userMessage: payload.userMessage } : {}),
          ...(metadata !== undefined ? { metadata } : {}),
        },
      },
    };
  }

  if (arm === 'callAgentFunction') {
    if (!isRecord(payload)) {
      return {
        issues: [...issues, {
          message: '"callAgentFunction" must be an object.',
          path: ['callAgentFunction'],
        }],
      };
    }
    checkAllowedKeys(payload, CALL_AGENT_FN_KEYS, ['callAgentFunction'], issues);
    if (!isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"callAgentFunction.surfaceId" must be a non-empty string.',
        path: ['callAgentFunction', 'surfaceId'],
      });
    }
    if (!isNonEmptyString(payload.functionCallId)) {
      issues.push({
        message: '"callAgentFunction.functionCallId" must be a non-empty string.',
        path: ['callAgentFunction', 'functionCallId'],
      });
    }
    const callFn = parseFunctionCall(
      payload.callFunction,
      ['callAgentFunction', 'callFunction'],
      false,
      issues,
    );
    if (
      issues.length > 0 || !isNonEmptyString(payload.surfaceId) ||
      !isNonEmptyString(payload.functionCallId) || !callFn
    ) return { issues };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        callAgentFunction: {
          surfaceId: payload.surfaceId,
          functionCallId: payload.functionCallId,
          callFunction: callFn,
        },
      },
    };
  }

  if (arm === 'rendererFunctionResponse') {
    const resp = parseFunctionResponse(payload, ['rendererFunctionResponse'], issues);
    if (issues.length > 0 || !resp) return { issues };
    return { value: { version: A2UI_PROTOCOL_VERSION, rendererFunctionResponse: resp } };
  }

  if (arm === 'error') {
    if (!isRecord(payload)) {
      return { issues: [...issues, { message: '"error" must be an object.', path: ['error'] }] };
    }
    if (!isNonEmptyString(payload.code)) {
      issues.push({ message: '"error.code" must be a non-empty string.', path: ['error', 'code'] });
    }
    if (!isNonEmptyString(payload.message)) {
      issues.push({
        message: '"error.message" must be a non-empty string.',
        path: ['error', 'message'],
      });
    }
    if (isNonEmptyString(payload.code) && isStructuredErrorCode(payload.code)) {
      checkAllowedKeys(payload, STRUCTURED_ERROR_KEYS, ['error'], issues);
      if (!isNonEmptyString(payload.surfaceId)) {
        issues.push({ message: '"error.surfaceId" is required.', path: ['error', 'surfaceId'] });
      }
      if (typeof payload.path !== 'string') {
        issues.push({ message: '"error.path" is required.', path: ['error', 'path'] });
      }
      if (
        issues.length > 0 || !isNonEmptyString(payload.surfaceId) ||
        typeof payload.path !== 'string' || !isNonEmptyString(payload.message)
      ) return { issues };
      return {
        value: {
          version: A2UI_PROTOCOL_VERSION,
          error: {
            code: payload.code,
            surfaceId: payload.surfaceId,
            path: payload.path,
            message: payload.message,
          },
        },
      };
    }

    const hasSurfaceKey = Object.hasOwn(payload, 'surfaceId') && payload.surfaceId !== undefined;
    const hasCallKey = Object.hasOwn(payload, 'functionCallId') &&
      payload.functionCallId !== undefined;
    if (hasSurfaceKey === hasCallKey) {
      issues.push({
        message: 'Generic error must provide exactly one of "surfaceId" or "functionCallId".',
        path: ['error'],
      });
    } else if (hasSurfaceKey && !isNonEmptyString(payload.surfaceId)) {
      issues.push({
        message: '"error.surfaceId" must be a non-empty string.',
        path: ['error', 'surfaceId'],
      });
    } else if (hasCallKey && !isNonEmptyString(payload.functionCallId)) {
      issues.push({
        message: '"error.functionCallId" must be a non-empty string.',
        path: ['error', 'functionCallId'],
      });
    }
    if (
      issues.length > 0 || !isNonEmptyString(payload.code) || !isNonEmptyString(payload.message)
    ) {
      return { issues };
    }
    const extras: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (k !== 'code' && k !== 'message' && k !== 'surfaceId' && k !== 'functionCallId') {
        extras[k] = v;
      }
    }
    const scope = isNonEmptyString(payload.surfaceId)
      ? { surfaceId: payload.surfaceId }
      : { functionCallId: payload.functionCallId as string };
    return {
      value: {
        version: A2UI_PROTOCOL_VERSION,
        error: { ...extras, code: payload.code, message: payload.message, ...scope },
      },
    };
  }

  issues.push({ message: `Unknown renderer-to-agent message arm "${arm}".`, path: [arm ?? ''] });
  return { issues };
}

/** Standard Schema (v1) validator for {@link RendererToAgentMessage} (zero runtime deps). */
export const rendererToAgentMessageSchema: StandardSchemaV1<unknown, RendererToAgentMessage> = {
  '~standard': { version: 1, vendor: 'netscript-ai-a2ui', validate: validateRendererToAgent },
};

/**
 * Parse and validate an incoming A2UI v1.0 {@link RendererToAgentMessage}.
 *
 * @param input Untrusted candidate renderer event payload.
 * @returns Structured `{ ok: true, value }` or `{ ok: false, issues }`.
 * @example
 * ```ts
 * import { parseRendererToAgentMessage } from '@netscript/ai/a2ui';
 *
 * parseRendererToAgentMessage({
 *   version: '1.0',
 *   rendererFunctionResponse: { functionCallId: 'fc-1', value: 42 },
 * }).ok; // true
 * ```
 */
export function parseRendererToAgentMessage(
  input: unknown,
):
  | { readonly ok: true; readonly value: RendererToAgentMessage }
  | { readonly ok: false; readonly issues: readonly A2uiValidationIssue[] } {
  const result = validateRendererToAgent(input);
  return 'value' in result
    ? { ok: true, value: result.value }
    : { ok: false, issues: result.issues };
}
