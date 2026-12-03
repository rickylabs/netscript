/**
 * Reserved sandbox-control classifier and per-method MCP Apps JSON-RPC 2.0 validators
 * (requests, notifications, and responses).
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type BridgePayloadBudgetOptions, validateBridgePayload } from './bridge.ts';
import {
  MCP_UI_DOWNLOAD_FILE_METHOD,
  MCP_UI_HOST_CONTEXT_CHANGED_METHOD,
  MCP_UI_INITIALIZE_METHOD,
  MCP_UI_INITIALIZED_METHOD,
  MCP_UI_MESSAGE_METHOD,
  MCP_UI_OPEN_LINK_METHOD,
  MCP_UI_REQUEST_DISPLAY_MODE_METHOD,
  MCP_UI_REQUEST_TEARDOWN_METHOD,
  MCP_UI_RESOURCE_TEARDOWN_METHOD,
  MCP_UI_SANDBOX_PROXY_READY_METHOD,
  MCP_UI_SANDBOX_RESOURCE_READY_METHOD,
  MCP_UI_SIZE_CHANGED_METHOD,
  MCP_UI_TOOL_CANCELLED_METHOD,
  MCP_UI_TOOL_INPUT_METHOD,
  MCP_UI_TOOL_INPUT_PARTIAL_METHOD,
  MCP_UI_TOOL_RESULT_METHOD,
  MCP_UI_UPDATE_MODEL_CONTEXT_METHOD,
  McpUiError,
} from './types.ts';

const SANDBOX_CONTROL_PREFIX = 'ui/notifications/sandbox-';

const KNOWN_BRIDGE_METHODS = new Set<string>([
  MCP_UI_OPEN_LINK_METHOD,
  MCP_UI_DOWNLOAD_FILE_METHOD,
  MCP_UI_MESSAGE_METHOD,
  MCP_UI_SANDBOX_PROXY_READY_METHOD,
  MCP_UI_SANDBOX_RESOURCE_READY_METHOD,
  MCP_UI_SIZE_CHANGED_METHOD,
  MCP_UI_TOOL_INPUT_METHOD,
  MCP_UI_TOOL_INPUT_PARTIAL_METHOD,
  MCP_UI_TOOL_RESULT_METHOD,
  MCP_UI_TOOL_CANCELLED_METHOD,
  MCP_UI_HOST_CONTEXT_CHANGED_METHOD,
  MCP_UI_UPDATE_MODEL_CONTEXT_METHOD,
  MCP_UI_REQUEST_TEARDOWN_METHOD,
  MCP_UI_RESOURCE_TEARDOWN_METHOD,
  MCP_UI_INITIALIZE_METHOD,
  MCP_UI_INITIALIZED_METHOD,
  MCP_UI_REQUEST_DISPLAY_MODE_METHOD,
  'tools/call',
  'resources/read',
  'ping',
  'notifications/message',
]);

/** Validated JSON-RPC 2.0 error object inside a bridge response. */
export interface ValidatedMcpUiBridgeError {
  /** Numeric JSON-RPC error code. */
  readonly code: number;
  /** Human-readable JSON-RPC error message. */
  readonly message: string;
  /** Optional structured error data. */
  readonly data?: unknown;
}

/** Validated MCP Apps JSON-RPC 2.0 bridge message (request, notification, or response). */
export interface ValidatedMcpUiBridgeMessage {
  /** JSON-RPC protocol version literal. */
  readonly jsonrpc: '2.0';
  /** Correlation identifier (required on responses; optional on requests/notifications). */
  readonly id?: string | number;
  /** Validated MCP Apps or MCP method name (present on requests/notifications). */
  readonly method?: string;
  /** Optional validated parameters record (on requests/notifications). */
  readonly params?: Readonly<Record<string, unknown>>;
  /** Result payload (on successful JSON-RPC responses). */
  readonly result?: unknown;
  /** Error object (on error JSON-RPC responses). */
  readonly error?: ValidatedMcpUiBridgeError;
}

/**
 * Return `true` for reserved proxy/host sandbox-control notifications (`ui/notifications/sandbox-*`)
 * that MUST NOT be forwarded from guest iframes to the host.
 */
export function isSandboxControlMethod(method: string): boolean {
  return method.startsWith(SANDBOX_CONTROL_PREFIX);
}

function isValidRpcId(id: unknown): id is string | number {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
}

function validateJsonRpcResponse(rec: Record<string, unknown>): ValidatedMcpUiBridgeMessage {
  if (!isValidRpcId(rec.id)) {
    throw new McpUiError(
      'Bridge JSON-RPC response requires a string or finite number id.',
      'MCP_UI_INVALID_MESSAGE',
    );
  }
  const hasResult = Object.hasOwn(rec, 'result');
  const hasError = Object.hasOwn(rec, 'error');
  if (hasResult === hasError) {
    throw new McpUiError(
      'Bridge JSON-RPC response must carry exactly one of "result" or "error".',
      'MCP_UI_INVALID_MESSAGE',
    );
  }
  if (hasError) {
    const err = rec.error;
    if (
      typeof err !== 'object' || err === null || Array.isArray(err) ||
      typeof (err as Record<string, unknown>).code !== 'number' ||
      !Number.isFinite((err as Record<string, unknown>).code) ||
      typeof (err as Record<string, unknown>).message !== 'string'
    ) {
      throw new McpUiError(
        'Bridge JSON-RPC error response requires numeric error.code and string error.message.',
        'MCP_UI_INVALID_MESSAGE',
      );
    }
    const errRec = err as Record<string, unknown>;
    return Object.freeze({
      jsonrpc: '2.0',
      id: rec.id,
      error: Object.freeze({
        code: errRec.code as number,
        message: errRec.message as string,
        ...(Object.hasOwn(errRec, 'data') ? { data: errRec.data } : {}),
      }),
    });
  }
  return Object.freeze({ jsonrpc: '2.0', id: rec.id, result: rec.result });
}

/** Validate an MCP Apps JSON-RPC 2.0 bridge message (request, notification, or response). */
export function validateMcpUiBridgeMessage(
  raw: unknown,
  options: BridgePayloadBudgetOptions = {},
): ValidatedMcpUiBridgeMessage {
  validateBridgePayload(raw, options);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new McpUiError('Bridge message must be a JSON-RPC object.', 'MCP_UI_INVALID_MESSAGE');
  }
  const rec = raw as Record<string, unknown>;
  if (rec.jsonrpc !== '2.0') {
    throw new McpUiError('Bridge message requires jsonrpc: "2.0".', 'MCP_UI_INVALID_MESSAGE');
  }
  if (rec.method === undefined && (Object.hasOwn(rec, 'result') || Object.hasOwn(rec, 'error'))) {
    return validateJsonRpcResponse(rec);
  }
  if (typeof rec.method !== 'string' || !KNOWN_BRIDGE_METHODS.has(rec.method)) {
    throw new McpUiError(
      `Unknown or unsupported MCP Apps bridge method "${String(rec.method)}".`,
      'MCP_UI_UNKNOWN_METHOD',
    );
  }
  if (rec.id !== undefined && !isValidRpcId(rec.id)) {
    throw new McpUiError(
      'Bridge message id must be a string or finite number.',
      'MCP_UI_INVALID_MESSAGE',
    );
  }
  const params = rec.params;
  if (
    params !== undefined &&
    (typeof params !== 'object' || params === null || Array.isArray(params))
  ) {
    throw new McpUiError('Bridge message params must be an object.', 'MCP_UI_INVALID_PARAMS');
  }
  const p = (params ?? {}) as Record<string, unknown>;

  if (rec.method === MCP_UI_OPEN_LINK_METHOD && (typeof p.url !== 'string' || p.url.length === 0)) {
    throw new McpUiError(
      'ui/open-link requires a non-empty string params.url.',
      'MCP_UI_INVALID_PARAMS',
    );
  }
  if (rec.method === MCP_UI_MESSAGE_METHOD && (p.role !== 'user' || !Array.isArray(p.content))) {
    throw new McpUiError(
      'ui/message requires params.role === "user" and array params.content.',
      'MCP_UI_INVALID_PARAMS',
    );
  }
  if (rec.method === MCP_UI_DOWNLOAD_FILE_METHOD && !Array.isArray(p.contents)) {
    throw new McpUiError(
      'ui/download-file requires array params.contents.',
      'MCP_UI_INVALID_PARAMS',
    );
  }
  if (
    rec.method === MCP_UI_REQUEST_DISPLAY_MODE_METHOD &&
    p.mode !== 'inline' && p.mode !== 'fullscreen' && p.mode !== 'pip'
  ) {
    throw new McpUiError(
      'ui/request-display-mode requires params.mode of "inline", "fullscreen", or "pip".',
      'MCP_UI_INVALID_PARAMS',
    );
  }
  if (rec.method === 'tools/call' && (typeof p.name !== 'string' || p.name.length === 0)) {
    throw new McpUiError(
      'tools/call requires a non-empty string params.name.',
      'MCP_UI_INVALID_PARAMS',
    );
  }
  if (rec.method === 'resources/read' && (typeof p.uri !== 'string' || p.uri.length === 0)) {
    throw new McpUiError(
      'resources/read requires a non-empty string params.uri.',
      'MCP_UI_INVALID_PARAMS',
    );
  }

  return Object.freeze({
    jsonrpc: '2.0',
    ...(rec.id !== undefined ? { id: rec.id as string | number } : {}),
    method: rec.method,
    ...(params !== undefined ? { params: p } : {}),
  });
}

/** Zero-dependency `StandardSchemaV1` validator for MCP Apps JSON-RPC 2.0 bridge messages. */
export const mcpUiBridgeMessageSchema: StandardSchemaV1<unknown, ValidatedMcpUiBridgeMessage> = {
  '~standard': {
    version: 1,
    vendor: 'netscript-ai-mcp-apps',
    validate(input: unknown) {
      try {
        return { value: validateMcpUiBridgeMessage(input) };
      } catch (err) {
        return {
          issues: [{ message: err instanceof Error ? err.message : 'Invalid bridge message.' }],
        };
      }
    },
  },
};
