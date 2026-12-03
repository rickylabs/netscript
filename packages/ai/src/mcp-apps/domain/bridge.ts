/**
 * Bounded pre-serialization postMessage payload validation (`validateBridgePayload` and
 * `parseBridgePayloadJson`) enforcing cycle detection, depth/node/UTF-8 byte budgets,
 * and forbidden prototype-key rejection BEFORE any serialization.
 *
 * @module
 */

import { McpUiError } from './types.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TEXT_ENCODER = new TextEncoder();

/** Resource limits enforced by {@link validateBridgePayload} and {@link parseBridgePayloadJson}. */
export interface BridgePayloadBudgetOptions {
  /** Maximum object/array nesting depth (default `10`). */
  readonly maxDepth?: number;
  /** Maximum traversed nodes (default `2048`). */
  readonly maxNodes?: number;
  /** Maximum cumulative UTF-8 byte budget (default `65536`). */
  readonly maxBytes?: number;
}

function utf8ByteLength(str: string): number {
  return TEXT_ENCODER.encode(str).byteLength;
}

/**
 * Validate an untrusted bridge payload BEFORE serialization with cycle detection, depth cap
 * (`10`), node cap (`2048`), UTF-8 byte budget (`65536`), and forbidden prototype-key rejection.
 *
 * Uses an ancestor stack for cycle detection while counting shared DAG references against the
 * node and byte budgets so neither cycles nor billion-laughs DAGs can exhaust memory.
 */
export function validateBridgePayload<T = unknown>(
  value: T,
  options: BridgePayloadBudgetOptions = {},
): T {
  const maxDepth = options.maxDepth ?? 10;
  const maxNodes = options.maxNodes ?? 2_048;
  const maxBytes = options.maxBytes ?? 65_536;

  let nodes = 0;
  let bytes = 0;
  const ancestors = new WeakSet<object>();

  const chargeBytes = (n: number): void => {
    bytes += n;
    if (bytes > maxBytes) {
      throw new McpUiError(
        `Bridge payload exceeds maximum byte budget (${maxBytes} bytes).`,
        'MCP_UI_PAYLOAD_BYTES_EXCEEDED',
      );
    }
  };

  const walk = (val: unknown, depth: number): void => {
    nodes++;
    if (nodes > maxNodes) {
      throw new McpUiError(
        `Bridge payload exceeds maximum node count (${maxNodes}).`,
        'MCP_UI_PAYLOAD_NODES_EXCEEDED',
      );
    }
    if (val === null || val === undefined) {
      chargeBytes(4);
      return;
    }
    const kind = typeof val;
    if (kind === 'boolean') {
      chargeBytes(val ? 4 : 5);
      return;
    }
    if (kind === 'number') {
      if (!Number.isFinite(val)) {
        throw new McpUiError('Bridge payload contains non-finite number.', 'MCP_UI_INVALID_VALUE');
      }
      chargeBytes(String(val).length);
      return;
    }
    if (kind === 'string') {
      chargeBytes(utf8ByteLength(val as string) + 2);
      return;
    }
    if (kind !== 'object') {
      throw new McpUiError(
        `Bridge payload contains unsupported "${kind}" value.`,
        'MCP_UI_INVALID_VALUE',
      );
    }

    const obj = val as object;
    if (ancestors.has(obj)) {
      throw new McpUiError('Bridge payload contains a cyclic reference.', 'MCP_UI_PAYLOAD_CYCLE');
    }
    if (depth >= maxDepth) {
      throw new McpUiError(
        `Bridge payload exceeds maximum nesting depth (${maxDepth}).`,
        'MCP_UI_PAYLOAD_DEPTH_EXCEEDED',
      );
    }

    ancestors.add(obj);
    try {
      if (Array.isArray(obj)) {
        if (Object.getPrototypeOf(obj) !== Array.prototype) {
          throw new McpUiError(
            'Bridge payload arrays must use the standard Array prototype.',
            'MCP_UI_INVALID_VALUE',
          );
        }
        if (obj.length > maxNodes - nodes) {
          throw new McpUiError(
            `Bridge payload exceeds maximum node count (${maxNodes}).`,
            'MCP_UI_PAYLOAD_NODES_EXCEEDED',
          );
        }
        if (Object.getOwnPropertySymbols(obj).length > 0) {
          throw new McpUiError(
            'Bridge payload arrays must not carry symbol properties.',
            'MCP_UI_INVALID_VALUE',
          );
        }
        for (const key of Object.getOwnPropertyNames(obj)) {
          if (key === 'length') continue;
          if (FORBIDDEN_KEYS.has(key)) {
            throw new McpUiError(
              `Bridge payload array contains forbidden prototype key "${key}".`,
              'MCP_UI_PAYLOAD_FORBIDDEN_KEY',
            );
          }
          const idx = Number(key);
          if (!Number.isInteger(idx) || idx < 0 || idx >= obj.length || String(idx) !== key) {
            throw new McpUiError(
              `Bridge payload array contains non-index own property "${key}".`,
              'MCP_UI_INVALID_VALUE',
            );
          }
        }
        chargeBytes(2);
        for (let i = 0; i < obj.length; i++) {
          walk(obj[i], depth + 1);
          chargeBytes(1);
        }
      } else {
        const proto = Object.getPrototypeOf(obj);
        if (proto !== Object.prototype && proto !== null) {
          throw new McpUiError(
            'Bridge payload must contain only JSON-compatible plain objects and arrays.',
            'MCP_UI_INVALID_VALUE',
          );
        }
        if (Object.getOwnPropertySymbols(obj).length > 0) {
          throw new McpUiError(
            'Bridge payload objects must not carry symbol properties.',
            'MCP_UI_INVALID_VALUE',
          );
        }
        chargeBytes(2);
        const rec = obj as Record<string, unknown>;
        for (const key of Object.getOwnPropertyNames(rec)) {
          if (FORBIDDEN_KEYS.has(key)) {
            throw new McpUiError(
              `Bridge payload contains forbidden prototype key "${key}".`,
              'MCP_UI_PAYLOAD_FORBIDDEN_KEY',
            );
          }
          chargeBytes(utf8ByteLength(key) + 4);
          walk(rec[key], depth + 1);
        }
      }
    } finally {
      ancestors.delete(obj);
    }
  };

  walk(value, 0);
  return value;
}

/**
 * Parse a JSON bridge payload string while enforcing the UTF-8 byte budget BEFORE `JSON.parse`,
 * followed by full structural {@link validateBridgePayload} inspection.
 */
export function parseBridgePayloadJson(
  raw: string,
  options: BridgePayloadBudgetOptions = {},
): unknown {
  const maxBytes = options.maxBytes ?? 65_536;
  if (raw.length > maxBytes || utf8ByteLength(raw) > maxBytes) {
    throw new McpUiError(
      `Raw JSON bridge payload exceeds maximum byte budget (${maxBytes} bytes).`,
      'MCP_UI_PAYLOAD_BYTES_EXCEEDED',
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new McpUiError(
      `Malformed JSON bridge payload: ${err instanceof Error ? err.message : String(err)}`,
      'MCP_UI_INVALID_JSON',
    );
  }
  return validateBridgePayload(parsed, options);
}
