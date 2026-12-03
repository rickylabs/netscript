/**
 * MCP App widget call and resource handler for `@netscript/fresh/ai/sandbox`.
 *
 * Enforces fail-closed server-held authorization in strict order:
 * 1. Startup `authorize` guard (throws unless `allowUnauthenticatedDevMode: true`).
 * 2. Raw HTTP body byte cap (`<= 64 KiB`) BEFORE `JSON.parse` + bounded `validateBridgePayload`.
 * 3. CSRF verification (`Origin` / `Sec-Fetch-Site` + optional token verifier).
 * 4. Principal authentication (`authorize(req)`).
 * 5. Server-held or HMAC-signed App Invocation Grant lookup/verification (authoritative `serverId`,
 *    `resourceUri`, and `allowedTools` come exclusively from the grant).
 * 6. Per-user delegated `resolveClient(ctx)` for BOTH `resources/read` and `tools/call` — failing
 *    closed (`403`) on resolution failure without ever falling back to a shared `clients` pool.
 * 7. `_meta.ui.visibility` enforcement ensuring model-only tools cannot be invoked by apps.
 * 8. OpenTelemetry `mcp.tool.call` / `mcp.resource.read` span with W3C `traceparent` propagation.
 *
 * @module
 */

import { assertToolCallableByCaller } from '@netscript/ai/mcp-apps';
import type { McpAppInvocationGrant } from './sandbox-handlers/mcp-app-grants.ts';
import {
  findExposedTool,
  freshAiMcpTracer,
  isResourcePermittedByGrant,
  type McpAppCallAttributes,
  type McpAppCallAttributeValue,
  type McpAppCallClientPool,
  type McpAppCallDelegatedClient,
  type McpAppCallHandlerOptions,
  type McpAppCallResourceResult,
  type McpAppCallServerClient,
  type McpAppCallSpan,
  type McpAppCallSpanKind,
  type McpAppCallSpanOptions,
  type McpAppCallToolDescriptor,
  type McpAppCallToolResult,
  type McpAppCallTraceContext,
  type McpAppCallTracer,
  type McpAppResolveClientContext,
  parentFromRequest,
  parseMcpAppBody,
  prefixedToolName,
  principalMatchesGrant,
  requestServerId,
  withMcpAppSpan,
} from './sandbox-handlers/mcp-app-call-types.ts';
import {
  DEFAULT_MAX_JSON_BODY_BYTES,
  readBoundedJsonBody,
  runSandboxAuthorize,
  sandboxJsonResponse,
  type SandboxPrincipal,
  verifyCsrfRequest,
} from './sandbox-handlers/security-guards.ts';

export type {
  McpAppCallAttributes,
  McpAppCallAttributeValue,
  McpAppCallClientPool,
  McpAppCallDelegatedClient,
  McpAppCallHandlerOptions,
  McpAppCallResourceResult,
  McpAppCallServerClient,
  McpAppCallSpan,
  McpAppCallSpanKind,
  McpAppCallSpanOptions,
  McpAppCallToolDescriptor,
  McpAppCallToolResult,
  McpAppCallTraceContext,
  McpAppCallTracer,
  McpAppResolveClientContext,
};

const DEFAULT_SERVER_QUERY_PARAM = 'serverId';
const DEFAULT_GRANT_HEADER = 'x-netscript-mcp-grant';
const MCP_APP_CALL_SPAN = 'mcp.tool.call';
const MCP_APP_READ_RESOURCE_SPAN = 'mcp.resource.read';

/**
 * Build a Fresh-compatible MCP App widget call and resource route handler.
 *
 * Throws synchronously at startup if `authorize` is omitted without
 * `allowUnauthenticatedDevMode: true`, or if neither `resolveClient` nor `clients` is supplied.
 *
 * @param options Auth, CSRF, grant store/verifier, delegated client resolver or pool, and tracer.
 * @returns A request handler suitable for Fresh route exports.
 */
export function createMcpAppCallHandler(
  options: McpAppCallHandlerOptions,
): (request: Request) => Promise<Response> {
  if (!options.authorize && options.allowUnauthenticatedDevMode !== true) {
    throw new Error(
      'createMcpAppCallHandler requires an `authorize` hook (pass `allowUnauthenticatedDevMode: true` only for local development).',
    );
  }
  if (!options.resolveClient && !options.clients) {
    throw new Error('createMcpAppCallHandler requires either `resolveClient` or `clients`.');
  }

  const queryParam = options.serverIdQueryParam ?? DEFAULT_SERVER_QUERY_PARAM;
  const grantHeader = options.grantHeaderName ?? DEFAULT_GRANT_HEADER;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  const tracer = options.tracer ?? freshAiMcpTracer();
  const now = options.now ?? Date.now;
  const hasGrantEnforcement = options.grants !== undefined || options.verifyGrant !== undefined;

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed.' }), {
        status: 405,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          allow: 'POST',
          'cache-control': 'no-store',
        },
      });
    }

    const bodyRead = await readBoundedJsonBody(request, maxBodyBytes);
    if (!bodyRead.ok) return bodyRead.response;

    const csrfFailure = await verifyCsrfRequest(request, options.csrf);
    if (csrfFailure) return csrfFailure;

    let principal: SandboxPrincipal | undefined;
    if (options.authorize) {
      const auth = await runSandboxAuthorize(options.authorize, request);
      if (!auth.ok) return auth.response;
      principal = auth.principal;
    }

    const body = parseMcpAppBody(bodyRead.value);
    if (body === null) {
      return sandboxJsonResponse(
        { ok: false, error: 'Expected a JSON tools/call or resources/read body.' },
        400,
      );
    }

    let verifiedGrant: McpAppInvocationGrant | undefined;
    let authoritativeServerId: string;

    if (hasGrantEnforcement) {
      const token = request.headers.get(grantHeader)?.trim() || body.grantToken;
      if (!token) {
        return sandboxJsonResponse({ ok: false, error: 'Missing MCP App invocation grant.' }, 403);
      }
      let grant: McpAppInvocationGrant | null | undefined = null;
      try {
        if (options.verifyGrant) {
          grant = await options.verifyGrant(token, request);
        } else if (options.grants) {
          grant = await options.grants.lookup(token);
        }
      } catch {
        grant = null;
      }
      if (!grant || grant.expiresAt <= now()) {
        return sandboxJsonResponse(
          { ok: false, error: 'Invalid or expired MCP App invocation grant.' },
          403,
        );
      }
      if (!principalMatchesGrant(grant, principal)) {
        return sandboxJsonResponse(
          { ok: false, error: 'MCP App invocation grant does not match caller principal.' },
          403,
        );
      }
      const queryServerId = requestServerId(request, queryParam);
      if (queryServerId !== null && queryServerId !== grant.serverId) {
        return sandboxJsonResponse(
          { ok: false, error: 'Query serverId does not match invocation grant.' },
          403,
        );
      }
      if (body.serverId !== undefined && body.serverId !== grant.serverId) {
        return sandboxJsonResponse(
          { ok: false, error: 'MCP widget may only call tools on its granted source server.' },
          403,
        );
      }
      if (
        body.resourceUri !== undefined && !isResourcePermittedByGrant(grant, body.resourceUri)
      ) {
        return sandboxJsonResponse(
          { ok: false, error: 'Resource URI is not permitted by invocation grant.' },
          403,
        );
      }
      if (body.operation === 'tools/call' && !grant.allowedTools.includes(body.toolName)) {
        return sandboxJsonResponse(
          { ok: false, error: `Tool "${body.toolName}" is not permitted by invocation grant.` },
          403,
        );
      }
      verifiedGrant = grant;
      authoritativeServerId = grant.serverId;
    } else {
      const queryServerId = requestServerId(request, queryParam);
      if (queryServerId === null) {
        return sandboxJsonResponse(
          { ok: false, error: `Expected ?${queryParam}=<server-id>.` },
          400,
        );
      }
      authoritativeServerId = queryServerId;
    }

    const spanName = body.operation === 'resources/read'
      ? MCP_APP_READ_RESOURCE_SPAN
      : MCP_APP_CALL_SPAN;

    return await withMcpAppSpan(tracer, spanName, parentFromRequest(request), async (span) => {
      span.setAttributes({
        'mcp.server.id': authoritativeServerId,
        ...(body.operation === 'tools/call'
          ? { 'mcp.tool.name': body.toolName }
          : { 'mcp.resource.uri': body.resourceUri }),
        'mcp.tool.thread_id': body.threadId,
        'mcp.tool.message_id': body.messageId,
        ...(principal ? { 'mcp.principal.id': principal.principalId } : {}),
      });

      if (body.serverId !== undefined && body.serverId !== authoritativeServerId) {
        span.setAttribute('mcp.tool.ok', false);
        return sandboxJsonResponse(
          { ok: false, error: 'MCP widget may only call tools on its source server.' },
          403,
        );
      }

      if (options.resolveClient) {
        let delegated: McpAppCallDelegatedClient | null | undefined = null;
        try {
          delegated = await options.resolveClient({
            request,
            signal: request.signal,
            principal,
            grant: verifiedGrant,
            serverId: authoritativeServerId,
            operation: body.operation,
          });
        } catch {
          delegated = null;
        }
        if (!delegated) {
          span.setAttribute('mcp.tool.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: 'Delegated MCP client resolution denied.' },
            403,
          );
        }

        if (body.operation === 'resources/read') {
          if (!delegated.readResource) {
            span.setAttribute('mcp.tool.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: 'Delegated MCP client does not support resources/read.' },
              403,
            );
          }
          const resource = await delegated.readResource(body.resourceUri, {
            signal: request.signal,
          });
          span.setAttribute('mcp.tool.ok', true);
          return sandboxJsonResponse({ ok: true, result: resource });
        }

        const tools = await delegated.listTools({ signal: request.signal });
        const matchedTool = findExposedTool(tools, authoritativeServerId, body.toolName);
        if (!matchedTool) {
          span.setAttribute('mcp.tool.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: `Tool not allowed: ${body.toolName}` },
            403,
          );
        }
        try {
          assertToolCallableByCaller(
            { name: matchedTool.name, _meta: matchedTool._meta },
            'app',
          );
        } catch {
          span.setAttribute('mcp.tool.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: `Tool "${body.toolName}" is not callable by MCP Apps.` },
            403,
          );
        }
        const result = await delegated.callTool(matchedTool.remoteName, body.args, {
          signal: request.signal,
        });
        span.setAttribute('mcp.tool.ok', true);
        return sandboxJsonResponse({ ok: true, result });
      }

      const pool = options.clients!;
      const server = pool.server(authoritativeServerId);
      if (server === undefined) {
        span.setAttribute('mcp.tool.ok', false);
        return sandboxJsonResponse(
          { ok: false, error: `Unknown MCP server: ${authoritativeServerId}` },
          404,
        );
      }

      if (body.operation === 'resources/read') {
        const readFn = pool.readResource
          ? () =>
            pool.readResource!(authoritativeServerId, body.resourceUri, {
              signal: request.signal,
            })
          : server.readResource
          ? () => server.readResource!(body.resourceUri, { signal: request.signal })
          : null;
        if (!readFn) {
          span.setAttribute('mcp.tool.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: 'MCP server pool does not support resources/read.' },
            403,
          );
        }
        const resource = await readFn();
        span.setAttribute('mcp.tool.ok', true);
        return sandboxJsonResponse({ ok: true, result: resource });
      }

      const tools = await server.listTools({ signal: request.signal });
      const matchedTool = findExposedTool(tools, authoritativeServerId, body.toolName);
      if (!matchedTool) {
        span.setAttribute('mcp.tool.ok', false);
        return sandboxJsonResponse(
          { ok: false, error: `Tool not allowed: ${body.toolName}` },
          403,
        );
      }
      try {
        assertToolCallableByCaller(
          { name: matchedTool.name, _meta: matchedTool._meta },
          'app',
        );
      } catch {
        span.setAttribute('mcp.tool.ok', false);
        return sandboxJsonResponse(
          { ok: false, error: `Tool "${body.toolName}" is not callable by MCP Apps.` },
          403,
        );
      }

      const result = await pool.callTool(
        prefixedToolName(authoritativeServerId, matchedTool.remoteName),
        body.args,
        { signal: request.signal },
      );
      span.setAttribute('mcp.tool.ok', true);
      return sandboxJsonResponse({ ok: true, result });
    });
  };
}
