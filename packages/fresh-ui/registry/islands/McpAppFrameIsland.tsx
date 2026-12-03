/**
 * @component McpAppFrameIsland
 * @layer 3
 * @depends theme-seed
 * @description Copy-owned Preact island mounting a two-origin sandboxed MCP Apps host frame
 * wired to a server-authorized `/api/mcp-apps/call` proxy using opaque App Invocation Grants.
 */

import type { VNode } from 'preact';
import {
  McpAppFrame,
  type McpAppFrameProps,
  type McpAppToolCallRequest,
  type McpAppToolCallResult,
} from '@netscript/fresh-ui/mcp-apps';

/** Props for {@link McpAppFrameIsland}. */
export interface McpAppFrameIslandProps extends Omit<McpAppFrameProps, 'onCallTool'> {
  /** Opaque server-minted App Invocation Grant token bound to this mounted MCP App. */
  readonly grantToken?: string;
  /** Server endpoint executing authorized `tools/call` requests. Defaults to `'/api/mcp-apps/call'`. */
  readonly callEndpoint?: string;
  /** Optional CSRF token forwarded as `X-CSRF-Token` on cookie-authenticated POST calls. */
  readonly csrfToken?: string;
  /** Optional custom tool-call handler replacing the default `/api/mcp-apps/call` transport. */
  readonly onCallTool?: (request: McpAppToolCallRequest) => Promise<McpAppToolCallResult>;
}

/**
 * Execute an authorized `tools/call` against a server-side `createMcpAppCallHandler` endpoint
 * using the canonical JSON-RPC payload shape `{ grantToken, method: 'tools/call', params }`.
 */
export async function invokeAuthorizedMcpTool(
  endpoint: string,
  grantToken: string,
  request: McpAppToolCallRequest,
  csrfToken?: string,
): Promise<McpAppToolCallResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (csrfToken) headers['x-csrf-token'] = csrfToken;
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({
      grantToken,
      method: 'tools/call',
      params: {
        name: request.name,
        arguments: request.arguments ?? {},
      },
    }),
  });
  if (!response.ok) {
    return {
      isError: true,
      content: [{
        type: 'text',
        text: `MCP App call denied (HTTP ${response.status}).`,
      }],
    };
  }
  const payload = await response.json();
  if (typeof payload === 'object' && payload !== null) {
    const envelope = payload as Record<string, unknown>;
    const candidate = envelope.ok === true &&
        typeof envelope.result === 'object' &&
        envelope.result !== null
      ? envelope.result as Record<string, unknown>
      : envelope;
    const structuredContent = typeof candidate.structuredContent === 'object' &&
        candidate.structuredContent !== null &&
        !Array.isArray(candidate.structuredContent)
      ? candidate.structuredContent as Readonly<Record<string, unknown>>
      : undefined;
    if (Array.isArray(candidate.content)) {
      const blocks = candidate.content.filter(
        (entry): entry is Readonly<Record<string, unknown>> =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      );
      return {
        content: blocks,
        ...(typeof candidate.isError === 'boolean' ? { isError: candidate.isError } : {}),
        ...(structuredContent ? { structuredContent } : {}),
      };
    }
    if (typeof candidate.content === 'string' || Array.isArray(candidate.contentBlocks)) {
      const isError = candidate.isError === true ||
        candidate.state === 'error' ||
        typeof candidate.error === 'string';
      const contentBlocks = Array.isArray(candidate.contentBlocks)
        ? candidate.contentBlocks.filter(
          (entry): entry is Readonly<Record<string, unknown>> =>
            typeof entry === 'object' && entry !== null && !Array.isArray(entry),
        )
        : [];
      const fallbackText = typeof candidate.error === 'string'
        ? candidate.error
        : typeof candidate.content === 'string'
        ? candidate.content
        : '';
      return {
        ...(isError ? { isError: true } : {}),
        ...(structuredContent ? { structuredContent } : {}),
        content: contentBlocks.length > 0 ? contentBlocks : [{ type: 'text', text: fallbackText }],
      };
    }
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

/**
 * Copy-owned two-origin MCP Apps island wrapping `<McpAppFrame>` and `/api/mcp-apps/call`.
 */
export default function McpAppFrameIsland(props: McpAppFrameIslandProps): VNode {
  const {
    grantToken,
    callEndpoint = '/api/mcp-apps/call',
    csrfToken,
    onCallTool,
    class: className,
    ...frameProps
  } = props;

  const resolvedCallTool = onCallTool ??
    (grantToken
      ? (request: McpAppToolCallRequest) =>
        invokeAuthorizedMcpTool(callEndpoint, grantToken, request, csrfToken)
      : undefined);

  return (
    <div
      class={className ? `ns-mcp-app-frame-island ${className}` : 'ns-mcp-app-frame-island'}
      data-scope='mcp-app-frame'
      data-part='root'
      style={{
        display: 'block',
        width: '100%',
        border: '1px solid var(--ns-border)',
        borderRadius: 'var(--ns-radius-lg)',
        background: 'var(--ns-surface-raised)',
        overflow: 'hidden',
      }}
    >
      <McpAppFrame {...frameProps} onCallTool={resolvedCallTool} />
    </div>
  );
}
