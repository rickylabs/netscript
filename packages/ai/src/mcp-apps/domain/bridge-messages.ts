/**
 * Reserved sandbox-control classifier, per-method MCP Apps JSON-RPC 2.0 validators,
 * and widget dimension clamping / resize throttling.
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
]);

/** Validated MCP Apps JSON-RPC 2.0 bridge message envelope. */
export interface ValidatedMcpUiBridgeMessage {
  /** JSON-RPC protocol version literal. */
  readonly jsonrpc: '2.0';
  /** Optional request correlation identifier. */
  readonly id?: string | number;
  /** Validated MCP Apps or MCP method name. */
  readonly method: string;
  /** Optional validated parameters record. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Bounds applied by {@link clampWidgetDimensions}. */
export interface WidgetDimensionBounds {
  /** Minimum height in CSS pixels (default `100`). */
  readonly minHeight?: number;
  /** Maximum height in CSS pixels (default `2000`). */
  readonly maxHeight?: number;
  /** Minimum width in CSS pixels (default `200`). */
  readonly minWidth?: number;
  /** Maximum width in CSS pixels (default `3000`). */
  readonly maxWidth?: number;
  /** Minimum pixel change required to emit an update (default `5`). */
  readonly minDeltaPx?: number;
}

/** Clamped widget dimensions produced by {@link clampWidgetDimensions}. */
export interface ClampedWidgetDimensions {
  /** Clamped CSS pixel height when supplied and finite. */
  readonly height?: number;
  /** Clamped CSS pixel width when supplied and finite. */
  readonly width?: number;
}

/** Stateful dimension resize throttle enforcing `minDeltaPx` and `throttleMs`. */
export interface WidgetDimensionThrottle {
  /** Evaluate a candidate resize update; returns clamped dimensions or `null` when suppressed. */
  accept(
    input: { readonly width?: unknown; readonly height?: unknown },
    nowMs?: number,
  ): ClampedWidgetDimensions | null;
}

/**
 * Return `true` for reserved proxy/host sandbox-control notifications (`ui/notifications/sandbox-*`)
 * that MUST NOT be forwarded from guest iframes to the host.
 */
export function isSandboxControlMethod(method: string): boolean {
  return method.startsWith(SANDBOX_CONTROL_PREFIX);
}

/** Validate an MCP Apps JSON-RPC 2.0 bridge message and method-specific required params. */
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
  if (typeof rec.method !== 'string' || !KNOWN_BRIDGE_METHODS.has(rec.method)) {
    throw new McpUiError(
      `Unknown or unsupported MCP Apps bridge method "${String(rec.method)}".`,
      'MCP_UI_UNKNOWN_METHOD',
    );
  }
  if (
    rec.id !== undefined && typeof rec.id !== 'string' &&
    !(typeof rec.id === 'number' && Number.isFinite(rec.id))
  ) {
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

/**
 * Clamp untrusted guest resize dimensions into safe host bounds
 * (`height: 100..2000`, `width: 200..3000` by default).
 */
export function clampWidgetDimensions(
  input: { readonly width?: unknown; readonly height?: unknown },
  bounds: WidgetDimensionBounds = {},
): ClampedWidgetDimensions {
  const minH = bounds.minHeight ?? 100;
  const maxH = bounds.maxHeight ?? 2_000;
  const minW = bounds.minWidth ?? 200;
  const maxW = bounds.maxWidth ?? 3_000;

  const clampAxis = (val: unknown, min: number, max: number): number | undefined => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
    return Math.round(Math.max(min, Math.min(max, val)));
  };

  const width = clampAxis(input.width, minW, maxW);
  const height = clampAxis(input.height, minH, maxH);
  return Object.freeze({
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  });
}

/**
 * Create a resize throttle enforcing {@link clampWidgetDimensions}, `minDeltaPx` (`5`),
 * and `throttleMs` (`100`) to prevent resize-loop thrashing from guest iframes.
 */
export function createDimensionThrottle(
  options: WidgetDimensionBounds & { readonly throttleMs?: number } = {},
): WidgetDimensionThrottle {
  const minDelta = options.minDeltaPx ?? 5;
  const throttleMs = options.throttleMs ?? 100;
  let lastEmitMs = -Infinity;
  let lastWidth: number | undefined;
  let lastHeight: number | undefined;

  return {
    accept(
      input: { readonly width?: unknown; readonly height?: unknown },
      nowMs = Date.now(),
    ): ClampedWidgetDimensions | null {
      const clamped = clampWidgetDimensions(input, options);
      if (clamped.width === undefined && clamped.height === undefined) return null;
      if (nowMs - lastEmitMs < throttleMs) return null;

      const widthChanged = clamped.width !== undefined &&
        (lastWidth === undefined || Math.abs(clamped.width - lastWidth) >= minDelta);
      const heightChanged = clamped.height !== undefined &&
        (lastHeight === undefined || Math.abs(clamped.height - lastHeight) >= minDelta);
      if (!widthChanged && !heightChanged) return null;

      lastEmitMs = nowMs;
      if (clamped.width !== undefined) lastWidth = clamped.width;
      if (clamped.height !== undefined) lastHeight = clamped.height;
      return clamped;
    },
  };
}
