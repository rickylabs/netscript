/**
 * Executable runtime for all 5 official A2UI MCP Catalog v1.0 functions:
 * `callMcpTool` (with latest-call-wins `targetDataPath` race guard), JMESPath `transformData`,
 * `updateDataModel`, `split`, and linear-time `regexCapture`.
 *
 * Strictly treats MCP tool outputs as inert data (never evaluating `@path` or `@call` objects
 * inside tool responses).
 *
 * @module
 */

import type { A2uiFunctionEvalContext } from '../../domain/basic-functions.ts';
import { applyDataModelUpdate, assertSafeDataModelValue } from '../../domain/schema/data-model.ts';
import { isA2uiCallerAllowed } from '../../domain/types.ts';
import {
  MCP_APP_RESOURCE_MIME_TYPE,
  type McpUiResourceCsp,
  type McpUiResourceMeta,
  type McpUiResourcePermissions,
  parseMcpUiResourceMeta,
  resolveToolUiResourceUri,
} from '../../../mcp-apps/mod.ts';
import { MCP_CATALOG_FUNCTIONS } from '../domain/catalog.ts';
import { evaluateJmespath } from '../domain/jmespath-eval.ts';
import { safeRegexCapture, safeRegexCaptureMany } from '../domain/safe-regex-capture.ts';

/** Raw MCP `CallToolResult` shape accepted by {@link createMcpCatalogFunctionRuntime}. */
export interface McpCatalogToolCallResult {
  /** Standard MCP content blocks (`text`, `resource`, etc.). */
  readonly content?: readonly Readonly<Record<string, unknown>>[];
  /** Optional typed structured content returned by the MCP server. */
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  /** `true` when the remote MCP tool signaled a tool-level error. */
  readonly isError?: boolean;
  /** Optional result-level `_meta` overrides. */
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** Structured payload returned by `callMcpTool` per A2UI MCP Catalog v1.0. */
export interface CallMcpToolPayload {
  /** Invoked MCP tool name. */
  readonly toolName: string;
  /** Arguments supplied to the MCP tool. */
  readonly toolInput: Readonly<Record<string, unknown>>;
  /** Raw inert MCP tool result object (never evaluated as expressions). */
  readonly toolResult: McpCatalogToolCallResult;
  /** Structured content when present on `toolResult`. */
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  /** Text blocks joined with `"\n"`. */
  readonly text: string;
  /** Parsed JSON object/array from `text` or multi-block JSON entries, omitted when none. */
  readonly json?: unknown;
  /** Associated MCP App `ui://` resource URI when present. */
  readonly resourceUri?: string;
  /** Inline MCP App HTML when present in the result or fetched via `readResource`. */
  readonly html?: string;
  /** Resource-level CSP allowlists when present. */
  readonly csp?: McpUiResourceCsp;
  /** Resource-level browser permissions when present. */
  readonly permissions?: McpUiResourcePermissions;
}

/** Configuration for {@link createMcpCatalogFunctionRuntime}. */
export interface McpCatalogFunctionRuntimeOptions {
  /** Injected MCP tool invoker (required when `callMcpTool` is executed). */
  readonly callTool?: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ) => Promise<McpCatalogToolCallResult>;
  /** Optional resource loader resolving a `ui://` URI into HTML + resource-level `_meta.ui`. */
  readonly readResource?: (
    uri: string,
    signal?: AbortSignal,
  ) => Promise<
    {
      readonly text?: string;
      readonly mimeType?: string;
      readonly _meta?: Readonly<Record<string, unknown>>;
    } | undefined
  >;
  /** Optional callback receiving data-model writes from `callMcpTool(targetDataPath)` and `updateDataModel`. */
  readonly onDataModelWrite?: (
    surfaceId: string,
    path: string,
    value: unknown,
  ) => void;
}

/** Context passed when invoking an A2UI MCP Catalog function. */
export interface McpCatalogFunctionEvalContext extends A2uiFunctionEvalContext {
  /** Target surface identifier (used to key latest-call-wins `targetDataPath` updates). */
  readonly surfaceId?: string;
  /** Optional cancellation signal for `callMcpTool`. */
  readonly signal?: AbortSignal;
}

/** Executable runtime for all 5 official A2UI MCP Catalog v1.0 functions. */
export interface McpCatalogFunctionRuntime {
  /** Execute a synchronous MCP Catalog data function (`transformData`, `updateDataModel`, `split`, `regexCapture`). */
  readonly invokeSync: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: McpCatalogFunctionEvalContext,
  ) => unknown;
  /** Execute any MCP Catalog function (including async `callMcpTool`). */
  readonly invoke: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: McpCatalogFunctionEvalContext,
  ) => Promise<unknown>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJsonContainer(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function extractTextAndJson(
  content: readonly Readonly<Record<string, unknown>>[] | undefined,
): { readonly text: string; readonly json?: unknown } {
  const textBlocks: string[] = [];
  for (const block of content ?? []) {
    if (block.type === 'text' && typeof block.text === 'string') {
      textBlocks.push(block.text);
    }
  }
  const text = textBlocks.join('\n');
  const fullParsed = tryParseJsonContainer(text);
  if (fullParsed !== undefined) {
    assertSafeDataModelValue(fullParsed);
    return { text, json: fullParsed };
  }
  if (textBlocks.length >= 2) {
    const parsedBlocks: unknown[] = [];
    for (const blockText of textBlocks) {
      const parsed = tryParseJsonContainer(blockText);
      if (parsed !== undefined) {
        assertSafeDataModelValue(parsed);
        parsedBlocks.push(parsed);
      }
    }
    if (parsedBlocks.length > 0) return { text, json: parsedBlocks };
  }
  return { text };
}

function resolveUpdatePointer(
  rawPath: string,
  context: McpCatalogFunctionEvalContext,
): string {
  if (rawPath.startsWith('/')) return rawPath;
  const scopeBase = context.scopes?.at(-1)?.basePath;
  if (!scopeBase || scopeBase === '/') {
    return rawPath === '' ? '/' : `/${rawPath}`;
  }
  return rawPath === '' ? scopeBase : `${scopeBase.replace(/\/$/, '')}/${rawPath}`;
}

function evalSplit(value: unknown, separator: unknown): unknown {
  if (typeof separator !== 'string') {
    throw new Error('MCP Catalog split() requires a string "separator".');
  }
  const splitOne = (str: string): string[] =>
    separator === '' ? Array.from(str) : str.split(separator);
  if (typeof value === 'string') return splitOne(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value.map((item) => splitOne(item as string));
  }
  throw new Error('MCP Catalog split() requires "value" to be a string or array of strings.');
}

function evalRegexCapture(value: unknown, pattern: unknown): unknown {
  if (typeof pattern !== 'string') {
    throw new Error('MCP Catalog regexCapture() requires a string "pattern".');
  }
  if (typeof value === 'string') return safeRegexCapture(value, pattern);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return safeRegexCaptureMany(value as readonly string[], pattern);
  }
  throw new Error(
    'MCP Catalog regexCapture() requires "value" to be a string or array of strings.',
  );
}

/**
 * Create the executable A2UI MCP Catalog v1.0 function runtime.
 */
export function createMcpCatalogFunctionRuntime(
  options: McpCatalogFunctionRuntimeOptions = {},
): McpCatalogFunctionRuntime {
  const latestCallSeq = new Map<string, number>();

  const validateEnvelope = (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: McpCatalogFunctionEvalContext,
  ): void => {
    if (!Object.hasOwn(MCP_CATALOG_FUNCTIONS, name)) {
      throw new Error(`Unknown A2UI MCP Catalog function "${name}".`);
    }
    const schema = MCP_CATALOG_FUNCTIONS[name]!;
    const caller = context.caller ?? 'renderer';
    if (!isA2uiCallerAllowed(schema.allowedCallers, caller)) {
      throw new Error(`MCP Catalog function "${name}" is not allowed for caller "${caller}".`);
    }
    for (const req of schema.requiredArgs ?? []) {
      if (!Object.hasOwn(args, req) || args[req] === undefined || args[req] === null) {
        throw new Error(`MCP Catalog function "${name}" is missing required argument "${req}".`);
      }
    }
  };

  const invokeSync = (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: McpCatalogFunctionEvalContext,
  ): unknown => {
    validateEnvelope(name, args, context);
    switch (name) {
      case 'transformData': {
        if (typeof args.jmespath !== 'string') {
          throw new Error('MCP Catalog transformData() requires a string "jmespath" expression.');
        }
        return evaluateJmespath(args.jmespath, args.data);
      }
      case 'updateDataModel': {
        if (!isPlainRecord(args.updates)) {
          throw new Error('MCP Catalog updateDataModel() requires an object "updates" map.');
        }
        const surfaceId = context.surfaceId ?? 'default';
        let model = context.dataModel;
        const staged: Array<{ readonly pointer: string; readonly value: unknown }> = [];
        for (const [rawPath, val] of Object.entries(args.updates)) {
          const pointer = resolveUpdatePointer(rawPath, context);
          assertSafeDataModelValue(val);
          model = applyDataModelUpdate(model, pointer, val);
          staged.push({ pointer, value: structuredClone(val) });
        }
        for (const entry of staged) {
          options.onDataModelWrite?.(surfaceId, entry.pointer, entry.value);
        }
        return undefined;
      }
      case 'split':
        return evalSplit(args.value, args.separator);
      case 'regexCapture':
        return evalRegexCapture(args.value, args.pattern);
      case 'callMcpTool':
        throw new Error('MCP Catalog callMcpTool() is asynchronous; call invoke() instead.');
      default:
        throw new Error(`Unhandled A2UI MCP Catalog function "${name}".`);
    }
  };

  const invoke = async (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: McpCatalogFunctionEvalContext,
  ): Promise<unknown> => {
    if (name !== 'callMcpTool') return invokeSync(name, args, context);
    validateEnvelope(name, args, context);

    if (!options.callTool) {
      throw new Error('MCP Catalog callMcpTool() requires a configured callTool handler.');
    }
    if (typeof args.name !== 'string' || args.name.length === 0) {
      throw new Error('MCP Catalog callMcpTool() requires a non-empty string "name".');
    }
    if (args.arguments !== undefined && !isPlainRecord(args.arguments)) {
      throw new Error('MCP Catalog callMcpTool() requires "arguments" to be an object.');
    }
    const toolInput = isPlainRecord(args.arguments) ? args.arguments : {};
    const targetDataPath = typeof args.targetDataPath === 'string' && args.targetDataPath.length > 0
      ? resolveUpdatePointer(args.targetDataPath, context)
      : undefined;
    const surfaceId = context.surfaceId ?? 'default';
    const raceKey = targetDataPath !== undefined ? `${surfaceId}\0${targetDataPath}` : undefined;
    const mySeq = raceKey !== undefined ? (latestCallSeq.get(raceKey) ?? 0) + 1 : 0;
    if (raceKey !== undefined) latestCallSeq.set(raceKey, mySeq);

    try {
      const rawResult = await options.callTool(args.name, toolInput, context.signal);
      if (!rawResult || typeof rawResult !== 'object') {
        throw new Error(`MCP tool "${args.name}" returned no result.`);
      }
      if (rawResult.isError === true) {
        const { text } = extractTextAndJson(rawResult.content);
        throw new Error(text || `MCP tool "${args.name}" returned isError: true.`);
      }

      assertSafeDataModelValue(rawResult);
      const { text, json } = extractTextAndJson(rawResult.content);

      // Extract optional MCP App resource URI; resource-level CSP/permissions come strictly from
      // embedded resource blocks or resources/read (never tool-level or result-level _meta).
      let resourceUri = resolveToolUiResourceUri(rawResult._meta);
      let html: string | undefined;
      let resourceMeta: McpUiResourceMeta | undefined;

      for (const block of rawResult.content ?? []) {
        if (block.type === 'resource' && isPlainRecord(block.resource)) {
          const res = block.resource;
          if (typeof res.uri === 'string' && res.uri.startsWith('ui://')) {
            resourceUri = res.uri;
            if (typeof res.text === 'string') html = res.text;
            const blockMeta = parseMcpUiResourceMeta(res._meta);
            if (blockMeta) resourceMeta = { ...(resourceMeta ?? {}), ...blockMeta };
          }
        }
      }

      if (resourceUri && html === undefined && options.readResource) {
        const loaded = await options.readResource(resourceUri, context.signal);
        if (loaded && (!loaded.mimeType || loaded.mimeType === MCP_APP_RESOURCE_MIME_TYPE)) {
          assertSafeDataModelValue(loaded);
          if (typeof loaded.text === 'string') html = loaded.text;
          const loadedMeta = parseMcpUiResourceMeta(loaded._meta);
          if (loadedMeta) resourceMeta = { ...(resourceMeta ?? {}), ...loadedMeta };
        }
      }

      const payload: CallMcpToolPayload = Object.freeze({
        toolName: args.name,
        toolInput: structuredClone(toolInput),
        toolResult: structuredClone(rawResult),
        ...(rawResult.structuredContent !== undefined
          ? { structuredContent: structuredClone(rawResult.structuredContent) }
          : {}),
        text,
        ...(json !== undefined ? { json: structuredClone(json) } : {}),
        ...(resourceUri !== undefined ? { resourceUri } : {}),
        ...(html !== undefined ? { html } : {}),
        ...(resourceMeta?.csp !== undefined ? { csp: resourceMeta.csp } : {}),
        ...(resourceMeta?.permissions !== undefined
          ? { permissions: resourceMeta.permissions }
          : {}),
      });

      // Latest-call-wins race guard: skip writing if a newer call to targetDataPath has started.
      if (
        raceKey !== undefined && targetDataPath !== undefined &&
        latestCallSeq.get(raceKey) === mySeq
      ) {
        options.onDataModelWrite?.(surfaceId, targetDataPath, structuredClone(payload));
      }
      return payload;
    } finally {
      if (raceKey !== undefined && latestCallSeq.get(raceKey) === mySeq) {
        latestCallSeq.delete(raceKey);
      }
    }
  };

  return { invokeSync, invoke };
}
