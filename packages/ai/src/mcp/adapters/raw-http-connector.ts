/**
 * Raw Streamable-HTTP JSON-RPC 2.0 MCP client connector preserving full tool `_meta`,
 * typed `structuredContent`, raw `contentBlocks`, result-level `_meta` overrides,
 * `resources/list` + `resources/read` metadata, cursor pagination, per-call delegated
 * auth/principal/trace headers (stripping shared credentials), and both MCP `2025-11-25`
 * (session init) and `2026-07-28` (stateless per-request `_meta`) capability negotiation.
 *
 * @module
 */

import { AiError } from '../../contracts/errors.ts';
import { MCP_APP_RESOURCE_MIME_TYPE, MCP_APPS_EXTENSION_ID } from '../../mcp-apps/domain/types.ts';
import { AI_PACKAGE_VERSION } from '../../package-metadata.generated.ts';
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
import {
  assertSafeHeaderValue,
  buildRawMcpRequestHeaders,
  isWireRecord,
  parseRawJsonRpcResponse,
  readBoundedResponseText,
} from './raw-http-wire.ts';

/** Options configuring {@link createRawHttpMcpConnector}. */
export interface RawHttpMcpConnectorOptions {
  /** MCP protocol negotiation era (`'2025-11-25'` default, or `'2026-07-28'` stateless per-request). */
  readonly protocolVersion?: McpProtocolVersion;
  /** Client capabilities advertised during init / per request (omit `extensions` for non-UI hosts). */
  readonly clientCapabilities?: Readonly<Record<string, unknown>>;
  /** Client identification sent during `initialize`. */
  readonly clientInfo?: { readonly name: string; readonly version: string };
  /** Hard byte limit for a single HTTP/SSE JSON-RPC response body (default `4 MiB`). */
  readonly maxResponseBytes?: number;
}

const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_PAGINATION_PAGES = 100;
const MCP_META_PROTOCOL_VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const MCP_META_CLIENT_CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';

const DEFAULT_CLIENT_CAPABILITIES: Readonly<Record<string, unknown>> = Object.freeze({
  extensions: Object.freeze({
    [MCP_APPS_EXTENSION_ID]: Object.freeze({
      mimeTypes: Object.freeze([MCP_APP_RESOURCE_MIME_TYPE]),
    }),
  }),
});

function toToolDescriptor(serverId: string, raw: unknown): McpToolDescriptor {
  if (!isWireRecord(raw) || typeof raw.name !== 'string') {
    throw new AiError(`Invalid MCP tool descriptor returned by server "${serverId}".`);
  }
  const inputSchema = isWireRecord(raw.inputSchema) ? raw.inputSchema : {};
  return {
    name: raw.name,
    remoteName: raw.name,
    serverId,
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    parameters: { type: 'object', ...inputSchema },
    ...(isWireRecord(raw.outputSchema) ? { outputSchema: raw.outputSchema } : {}),
    ...(isWireRecord(raw._meta) ? { _meta: raw._meta } : {}),
  };
}

function toResourceDescriptor(raw: unknown): McpResourceDescriptor | undefined {
  if (!isWireRecord(raw) || typeof raw.uri !== 'string') return undefined;
  return {
    uri: raw.uri,
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(typeof raw.mimeType === 'string' ? { mimeType: raw.mimeType } : {}),
    ...(isWireRecord(raw._meta) ? { _meta: raw._meta } : {}),
  };
}

function stringifyToolContent(content: unknown): string {
  return typeof content === 'string' ? content : JSON.stringify(content ?? null);
}

/**
 * Create a raw Streamable-HTTP JSON-RPC 2.0 MCP connector preserving full `_meta`,
 * `structuredContent`, raw `contentBlocks`, cursor pagination, `resources/list` + `resources/read`,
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
    const baseHeaders = isWireRecord(config.headers)
      ? (config.headers as Readonly<Record<string, string>>)
      : {};
    const sharedAuthHeaderNames = Array.isArray(config.authHeaderNames)
      ? (config.authHeaderNames.filter((h): h is string => typeof h === 'string'))
      : [];
    const maxResponseBytes = defaults.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const protocolVersion: McpProtocolVersion =
      (config.protocolVersion === '2026-07-28' || config.protocolVersion === '2025-11-25')
        ? config.protocolVersion
        : defaults.protocolVersion ?? '2025-11-25';
    const defaultCapabilities = isWireRecord(config.clientCapabilities)
      ? config.clientCapabilities
      : defaults.clientCapabilities !== undefined
      ? defaults.clientCapabilities
      : DEFAULT_CLIENT_CAPABILITIES;
    const clientInfo = defaults.clientInfo ?? {
      name: 'netscript-ai',
      version: AI_PACKAGE_VERSION,
    };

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
      if (effectiveVersion === '2026-07-28' && method !== 'initialize') {
        const existingMeta = isWireRecord(wireParams._meta) ? wireParams._meta : {};
        wireParams._meta = {
          ...existingMeta,
          [MCP_META_PROTOCOL_VERSION_KEY]: effectiveVersion,
          ...(effectiveCaps !== undefined
            ? { [MCP_META_CLIENT_CAPABILITIES_KEY]: effectiveCaps }
            : {}),
        };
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
        redirect: 'error',
        headers: buildRawMcpRequestHeaders(
          baseHeaders,
          sharedAuthHeaderNames,
          effectiveVersion,
          sessionId,
          options,
        ),
        body: JSON.stringify(payload),
        signal: options?.signal ?? connectOpts.signal,
      });

      if (effectiveVersion === '2025-11-25') {
        const respSession = response.headers.get('mcp-session-id');
        if (respSession) sessionId = assertSafeHeaderValue('Mcp-Session-Id', respSession);
      }

      if (!response.ok) {
        const errText = await readBoundedResponseText(response, 65_536, config.serverId)
          .catch(() => response.statusText);
        throw new AiError(
          `MCP server "${config.serverId}" HTTP ${response.status} on "${method}": ${errText}`,
        );
      }
      if (isNotification || response.status === 202 || response.status === 204) {
        await response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      const rpcResp = await parseRawJsonRpcResponse(
        response,
        id,
        maxResponseBytes,
        config.serverId,
      );
      if (isWireRecord(rpcResp) && isWireRecord(rpcResp.error)) {
        const msg = typeof rpcResp.error.message === 'string'
          ? rpcResp.error.message
          : 'JSON-RPC error';
        throw new AiError(`MCP server "${config.serverId}" error on "${method}": ${msg}`);
      }
      return isWireRecord(rpcResp) ? rpcResp.result : rpcResp;
    };

    if (protocolVersion === '2025-11-25') {
      await sendRpc(
        'initialize',
        { protocolVersion, capabilities: defaultCapabilities, clientInfo },
        { signal: connectOpts.signal },
      );
      await sendRpc('notifications/initialized', undefined, { signal: connectOpts.signal }, true);
    }

    return {
      async listTools(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]> {
        const all: McpToolDescriptor[] = [];
        const seenCursors = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < MAX_PAGINATION_PAGES; page++) {
          const result = await sendRpc(
            'tools/list',
            cursor !== undefined ? { cursor } : {},
            options,
          );
          const tools = isWireRecord(result) && Array.isArray(result.tools) ? result.tools : [];
          for (const t of tools) all.push(toToolDescriptor(config.serverId, t));
          const nextCursor = isWireRecord(result) && typeof result.nextCursor === 'string' &&
              result.nextCursor.length > 0
            ? result.nextCursor
            : undefined;
          if (!nextCursor || seenCursors.has(nextCursor)) break;
          seenCursors.add(nextCursor);
          cursor = nextCursor;
        }
        return all;
      },

      async callTool(
        name: string,
        args: Readonly<Record<string, unknown>>,
        options?: McpConnectOptions,
      ): Promise<McpToolResult> {
        const result = await sendRpc('tools/call', { name, arguments: args }, options);
        const rec = isWireRecord(result) ? result : {};
        const contentBlocks = Array.isArray(rec.content)
          ? (rec.content.filter(isWireRecord) as readonly Readonly<Record<string, unknown>>[])
          : undefined;
        const structuredContent = isWireRecord(rec.structuredContent)
          ? rec.structuredContent
          : undefined;
        const meta = isWireRecord(rec._meta) ? rec._meta : undefined;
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
        const rawContents = isWireRecord(result) && Array.isArray(result.contents)
          ? result.contents
          : [];
        const contents: McpResourceContent[] = [];
        for (const item of rawContents) {
          if (!isWireRecord(item) || typeof item.uri !== 'string') continue;
          contents.push({
            ...item,
            uri: item.uri,
            ...(typeof item.mimeType === 'string' ? { mimeType: item.mimeType } : {}),
            ...(typeof item.text === 'string' ? { text: item.text } : {}),
            ...(typeof item.blob === 'string' ? { blob: item.blob } : {}),
            ...(isWireRecord(item._meta) ? { _meta: item._meta } : {}),
          });
        }
        return { contents };
      },

      async listResources(options?: McpConnectOptions): Promise<readonly McpResourceDescriptor[]> {
        const out: McpResourceDescriptor[] = [];
        const seenCursors = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < MAX_PAGINATION_PAGES; page++) {
          const result = await sendRpc(
            'resources/list',
            cursor !== undefined ? { cursor } : {},
            options,
          );
          const rawList = isWireRecord(result) && Array.isArray(result.resources)
            ? result.resources
            : [];
          for (const entry of rawList) {
            const parsed = toResourceDescriptor(entry);
            if (parsed) out.push(parsed);
          }
          const nextCursor = isWireRecord(result) && typeof result.nextCursor === 'string' &&
              result.nextCursor.length > 0
            ? result.nextCursor
            : undefined;
          if (!nextCursor || seenCursors.has(nextCursor)) break;
          seenCursors.add(nextCursor);
          cursor = nextCursor;
        }
        return out;
      },

      async close(options?: McpConnectOptions): Promise<void> {
        if (sessionId && protocolVersion === '2025-11-25') {
          try {
            await fetcher(url, {
              method: 'DELETE',
              redirect: 'error',
              headers: buildRawMcpRequestHeaders(
                baseHeaders,
                sharedAuthHeaderNames,
                protocolVersion,
                sessionId,
                options,
              ),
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
