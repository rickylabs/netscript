/**
 * Raw Streamable-HTTP JSON-RPC 2.0 MCP client connector preserving full tool `_meta`,
 * typed `structuredContent`, raw `contentBlocks`, result-level `_meta` overrides,
 * `resources/list` + `resources/read` metadata, per-call delegated auth/principal/trace
 * headers, and both MCP `2025-11-25` (session init) and `2026-07-28` (per-request)
 * capability negotiation.
 *
 * @module
 */

import { AiError } from '../../contracts/errors.ts';
import { MCP_APP_RESOURCE_MIME_TYPE, MCP_APPS_EXTENSION_ID } from '../../mcp-apps/domain/types.ts';
import type {
  McpClientConnection,
  McpClientConnector,
  McpConnectOptions,
  McpConnectorConfig,
  McpProtocolVersion,
  McpReadResourceResult,
  McpResourceContent,
  McpResourceDescriptor,
  McpToolDescriptor,
  McpToolResult,
} from '../../ports/mcp-transport.ts';
import { headersForAuth } from '../application/auth.ts';

/** Options configuring {@link createRawHttpMcpConnector}. */
export interface RawHttpMcpConnectorOptions {
  /** MCP protocol negotiation era (`'2025-11-25'` default, or `'2026-07-28'` stateless per-request). */
  readonly protocolVersion?: McpProtocolVersion;
  /** Client capabilities advertised during init / per request (omit `extensions` for non-UI hosts). */
  readonly clientCapabilities?: Readonly<Record<string, unknown>>;
  /** Client identification sent during `initialize`. */
  readonly clientInfo?: { readonly name: string; readonly version: string };
}

const DEFAULT_CLIENT_CAPABILITIES: Readonly<Record<string, unknown>> = Object.freeze({
  extensions: Object.freeze({
    [MCP_APPS_EXTENSION_ID]: Object.freeze({
      mimeTypes: Object.freeze([MCP_APP_RESOURCE_MIME_TYPE]),
    }),
  }),
});

const HEADER_CRLF_RE = /[\r\n]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSafeHeaderValue(name: string, value: string): string {
  if (HEADER_CRLF_RE.test(value)) {
    throw new AiError(`Invalid CR/LF characters in MCP HTTP header "${name}".`);
  }
  return value;
}

function setHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
  value: string,
): void {
  const safeName = assertSafeHeaderValue(name, name);
  const safeVal = assertSafeHeaderValue(safeName, value);
  const lower = safeName.toLowerCase();
  for (const existing of Object.keys(headers)) {
    if (existing.toLowerCase() === lower) delete headers[existing];
  }
  headers[safeName] = safeVal;
}

function buildRequestHeaders(
  baseHeaders: Readonly<Record<string, string>>,
  protocolVersion: McpProtocolVersion,
  sessionId: string | undefined,
  options?: McpConnectOptions,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': protocolVersion,
  };
  for (const [k, v] of Object.entries(baseHeaders)) {
    setHeaderCaseInsensitive(headers, k, v);
  }
  if (sessionId) setHeaderCaseInsensitive(headers, 'Mcp-Session-Id', sessionId);

  const ctx = options?.context;
  if (ctx?.auth) {
    for (const [k, v] of Object.entries(headersForAuth(ctx.auth))) {
      setHeaderCaseInsensitive(headers, k, v);
    }
  }
  if (ctx?.traceparent) {
    setHeaderCaseInsensitive(headers, 'traceparent', ctx.traceparent);
  }
  if (ctx?.principal?.id) {
    setHeaderCaseInsensitive(headers, 'X-NetScript-Principal-Id', ctx.principal.id);
  }
  return headers;
}

async function parseJsonRpcResponse(
  response: Response,
  expectedId: number | undefined,
): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const body = await response.text();
    let matched: unknown;
    let lastResponse: unknown;
    for (const block of body.split(/\r?\n\r?\n/)) {
      const dataLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
      }
      const payload = dataLines.join('\n').trim();
      if (payload.length === 0) continue;
      const parsed = JSON.parse(payload);
      if (isRecord(parsed) && expectedId !== undefined && parsed.id === expectedId) {
        matched = parsed;
      }
      if (isRecord(parsed) && ('result' in parsed || 'error' in parsed)) {
        lastResponse = parsed;
      }
    }
    return matched ?? lastResponse;
  }
  const text = await response.text();
  return text.trim().length === 0 ? undefined : JSON.parse(text);
}

function toToolDescriptor(serverId: string, raw: unknown): McpToolDescriptor {
  if (!isRecord(raw) || typeof raw.name !== 'string') {
    throw new AiError(`Invalid MCP tool descriptor returned by server "${serverId}".`);
  }
  const inputSchema = isRecord(raw.inputSchema) ? raw.inputSchema : {};
  return {
    name: raw.name,
    remoteName: raw.name,
    serverId,
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    parameters: { type: 'object', ...inputSchema },
    ...(isRecord(raw.outputSchema) ? { outputSchema: raw.outputSchema } : {}),
    ...(isRecord(raw._meta) ? { _meta: raw._meta } : {}),
  };
}

function toResourceDescriptor(raw: unknown): McpResourceDescriptor | undefined {
  if (!isRecord(raw) || typeof raw.uri !== 'string') return undefined;
  return {
    uri: raw.uri,
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(typeof raw.mimeType === 'string' ? { mimeType: raw.mimeType } : {}),
    ...(isRecord(raw._meta) ? { _meta: raw._meta } : {}),
  };
}

function stringifyToolContent(content: unknown): string {
  if (typeof content === 'string') return content;
  return JSON.stringify(content ?? null);
}

/**
 * Create a raw Streamable-HTTP JSON-RPC 2.0 MCP connector preserving full `_meta`,
 * `structuredContent`, raw `contentBlocks`, `resources/list` + `resources/read`,
 * per-call delegated auth/principal/trace headers, and `2025-11-25` vs `2026-07-28` negotiation.
 */
export function createRawHttpMcpConnector(
  defaults: RawHttpMcpConnectorOptions = {},
): McpClientConnector {
  return async (
    config: McpConnectorConfig,
    connectOpts: { readonly signal: AbortSignal },
  ): Promise<McpClientConnection> => {
    connectOpts.signal.throwIfAborted();
    const url = typeof config.url === 'string' ? config.url : '';
    if (!url) {
      throw new AiError(`Raw MCP HTTP connector requires a string "url" for "${config.serverId}".`);
    }

    const fetcher = config.fetch ?? fetch;
    const baseHeaders = isRecord(config.headers)
      ? (config.headers as Readonly<Record<string, string>>)
      : {};
    const protocolVersion: McpProtocolVersion =
      (config.protocolVersion === '2026-07-28' || config.protocolVersion === '2025-11-25')
        ? config.protocolVersion
        : defaults.protocolVersion ?? '2025-11-25';
    const defaultCapabilities = isRecord(config.clientCapabilities)
      ? config.clientCapabilities
      : defaults.clientCapabilities !== undefined
      ? defaults.clientCapabilities
      : DEFAULT_CLIENT_CAPABILITIES;
    const clientInfo = defaults.clientInfo ?? { name: 'netscript-ai', version: '0.0.10' };

    let rpcSeq = 0;
    let sessionId: string | undefined;

    const sendRpc = async (
      method: string,
      params: Record<string, unknown> | undefined,
      options?: McpConnectOptions,
      isNotification = false,
    ): Promise<unknown> => {
      const effectiveVersion = options?.protocolVersion ?? protocolVersion;
      const effectiveCaps = options?.context?.clientCapabilities ??
        options?.clientCapabilities ??
        (effectiveVersion === '2026-07-28' ? defaultCapabilities : undefined);
      const wireParams: Record<string, unknown> = params ? { ...params } : {};
      if (
        effectiveVersion === '2026-07-28' && effectiveCaps !== undefined && method !== 'initialize'
      ) {
        const existingMeta = isRecord(wireParams._meta) ? wireParams._meta : {};
        wireParams._meta = { ...existingMeta, clientCapabilities: effectiveCaps };
      }

      const id = isNotification ? undefined : ++rpcSeq;
      const payload = isNotification
        ? {
          jsonrpc: '2.0',
          method,
          ...(Object.keys(wireParams).length > 0 ? { params: wireParams } : {}),
        }
        : {
          jsonrpc: '2.0',
          id,
          method,
          ...(Object.keys(wireParams).length > 0 ? { params: wireParams } : {}),
        };

      const response = await fetcher(url, {
        method: 'POST',
        headers: buildRequestHeaders(baseHeaders, effectiveVersion, sessionId, options),
        body: JSON.stringify(payload),
        signal: options?.signal ?? connectOpts.signal,
      });

      const respSession = response.headers.get('mcp-session-id');
      if (respSession) sessionId = assertSafeHeaderValue('Mcp-Session-Id', respSession);

      if (!response.ok) {
        const errText = await response.text().catch(() => response.statusText);
        throw new AiError(
          `MCP server "${config.serverId}" HTTP ${response.status} on "${method}": ${errText}`,
        );
      }
      if (isNotification || response.status === 202 || response.status === 204) {
        return undefined;
      }
      const rpcResp = await parseJsonRpcResponse(response, id);
      if (isRecord(rpcResp) && isRecord(rpcResp.error)) {
        const msg = typeof rpcResp.error.message === 'string'
          ? rpcResp.error.message
          : 'JSON-RPC error';
        throw new AiError(`MCP server "${config.serverId}" error on "${method}": ${msg}`);
      }
      return isRecord(rpcResp) ? rpcResp.result : rpcResp;
    };

    if (protocolVersion === '2025-11-25') {
      await sendRpc(
        'initialize',
        {
          protocolVersion,
          capabilities: defaultCapabilities,
          clientInfo,
        },
        { signal: connectOpts.signal },
      );
      await sendRpc('notifications/initialized', undefined, { signal: connectOpts.signal }, true);
    }

    return {
      async listTools(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]> {
        const result = await sendRpc('tools/list', {}, options);
        const tools = isRecord(result) && Array.isArray(result.tools) ? result.tools : [];
        return tools.map((t) => toToolDescriptor(config.serverId, t));
      },

      async callTool(
        name: string,
        args: Readonly<Record<string, unknown>>,
        options?: McpConnectOptions,
      ): Promise<McpToolResult> {
        const result = await sendRpc('tools/call', { name, arguments: args }, options);
        const rec = isRecord(result) ? result : {};
        const contentBlocks = Array.isArray(rec.content)
          ? (rec.content.filter(isRecord) as readonly Readonly<Record<string, unknown>>[])
          : undefined;
        const structuredContent = isRecord(rec.structuredContent)
          ? rec.structuredContent
          : undefined;
        const meta = isRecord(rec._meta) ? rec._meta : undefined;
        const isError = rec.isError === true;
        const serialized = stringifyToolContent(rec.content);
        return {
          toolCallId: name,
          content: serialized,
          ...(contentBlocks !== undefined ? { contentBlocks } : {}),
          ...(structuredContent !== undefined ? { structuredContent } : {}),
          ...(meta !== undefined ? { _meta: meta } : {}),
          ...(isError ? { isError: true } : {}),
          state: isError ? 'error' : 'complete',
          ...(isError ? { error: serialized } : {}),
        };
      },

      async readResource(
        uri: string,
        options?: McpConnectOptions,
      ): Promise<McpReadResourceResult> {
        const result = await sendRpc('resources/read', { uri }, options);
        const rawContents = isRecord(result) && Array.isArray(result.contents)
          ? result.contents
          : [];
        const contents: McpResourceContent[] = [];
        for (const item of rawContents) {
          if (!isRecord(item) || typeof item.uri !== 'string') continue;
          contents.push({
            ...item,
            uri: item.uri,
            ...(typeof item.mimeType === 'string' ? { mimeType: item.mimeType } : {}),
            ...(typeof item.text === 'string' ? { text: item.text } : {}),
            ...(typeof item.blob === 'string' ? { blob: item.blob } : {}),
            ...(isRecord(item._meta) ? { _meta: item._meta } : {}),
          });
        }
        return { contents };
      },

      async listResources(options?: McpConnectOptions): Promise<readonly McpResourceDescriptor[]> {
        const result = await sendRpc('resources/list', {}, options);
        const rawList = isRecord(result) && Array.isArray(result.resources) ? result.resources : [];
        const out: McpResourceDescriptor[] = [];
        for (const entry of rawList) {
          const parsed = toResourceDescriptor(entry);
          if (parsed) out.push(parsed);
        }
        return out;
      },

      async close(options?: McpConnectOptions): Promise<void> {
        if (sessionId && protocolVersion === '2025-11-25') {
          try {
            await fetcher(url, {
              method: 'DELETE',
              headers: buildRequestHeaders(baseHeaders, protocolVersion, sessionId, options),
              signal: options?.signal,
            });
          } catch {
            // Best-effort session teardown.
          }
          sessionId = undefined;
        }
      },
    };
  };
}
