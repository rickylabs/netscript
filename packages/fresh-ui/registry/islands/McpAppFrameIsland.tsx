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

async function invokeAuthorizedMcpTool(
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
      toolName: request.name,
      arguments: request.arguments ?? {},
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
  if (typeof payload === 'object' && payload !== null && Array.isArray(payload.content)) {
    return payload as McpAppToolCallResult;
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
